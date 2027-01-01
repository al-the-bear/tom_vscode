/* eslint-disable @typescript-eslint/naming-convention -- refs and resources as keys */
/**
 * The fixture of the RELEASE EXPLORER's sections of 10_cex6: a release todo's state with a manual phase todo (done)
 * and a process phase todo (running, its hold waiting), this window's lane items, the board's member cards,
 * dependencies (one across quests, one against the phase order), resources (an overlap in one phase), activity and
 * what needs attention.
 */

import type { ExplorerExtrasInput } from '../releaseExplorerModel';
import type { ReleaseTodoView } from '../releaseTodoView';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const member = (ref: string, state: string, status: string): any => {
    const [quest, id] = ref.split('/');
    return { ref, quest, id, title: id, where: 'walked', kind: 'group', status, state, phase: 0 };
};

export function releaseState(): ReleaseTodoView {
    return {
        quest: 'q', releaseTodo: 'rel1', release: 'app@1.5.0', product: 'app',
        process: { process: 'tom_specs', position: 'phase3 › review', completed: false },
        phaseTodos: [
            { ref: 'q/ph2', id: 'ph2', releasePhase: 'phase2', status: 'completed', way: { way: 'manual' }, run: 'rel-app-1_5_0', currentPhase: -1, handChanges: [], members: [member('q/g1', 'done', 'completed')] },
            {
                ref: 'q/ph3', id: 'ph3', releasePhase: 'phase3', status: 'in-progress', way: { way: 'process', process: 'tom_specs_phase' }, run: 'rel-app-1_5_0', item: 'pi1', currentPhase: 0,
                hold: { verdict: 'wait', missing: ['core/c1'], text: 'core/c1 is not done' },
                handChanges: [{ kind: 'added', key: 'q/m9' }],
                members: [member('q/m1', 'running', 'in-progress'), member('core/c1', 'waiting', 'not-started')],
            },
        ],
        failures: ['q/m1'], overdue: [], findings: [],
    } as ReleaseTodoView;
}

/** The quest keeper's daily time that falls on 2026-12-17T09:00Z, as `HH:MM` of this machine's time zone. */
function heartbeatAtNine(): string {
    const at = new Date('2026-12-17T09:00:00.000Z');
    return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

export function extrasInput(): ExplorerExtrasInput {
    return {
        state: releaseState(),
        review: 'review: on, from the release todo',
        timers: { heartbeatTimes: [heartbeatAtNine()] },
        now: '2026-12-17T08:30:00.000Z',
        memberDetails: {
            'q/m1': {
                progress: { done: 1, total: 2 }, mode: 'releasebranch-strict (release-todo rel1)', review: 'no verdict yet', repositories: ['app'],
                todos: [
                    { ref: 'q/t1', title: 'First', status: 'completed', resources: ['git://github.com/me/app#lib/'] },
                    { ref: 'q/t2', title: 'Second', status: 'in-progress', resources: ['git://github.com/me/app#lib/'], claim: 'held by q/rel-app-1_5_0/t2' },
                ],
            },
        },
        items: [
            { id: 'pi1', run: 'rel-app-1_5_0', status: 'sending', phaseTodo: 'ph3', position: 'phase3/review', title: 'The phase 3 process' },
            { id: 'gi7', run: 'rel-app-1_5_0', status: 'error', member: 'q/m1', title: 'GROUP m1', error: 'overloaded' },
            { id: 'gi8', run: 'rel-app-1_5_0', status: 'pending', title: 'GROUP m2', leaseWait: 'waiting for git://github.com/me/app#lib/ (held by core/work)' },
        ],
        notified: ['done-ph2'],
        dependencies: [{ from: 'q/m1', to: 'q/g1' }, { from: 'q/m1', to: 'core/c1' }, { from: 'q/g1', to: 'q/m1' }],
        resources: [
            { resource: 'git://github.com/me/app#lib/', ref: 'q/m1', title: 'm1', phase: 1, phaseLabel: 'phase3', source: 'release' },
            { resource: 'git://github.com/me/app#lib/a.dart', ref: 'core/c1', title: 'c1', phase: 1, phaseLabel: 'phase3', source: 'todo' },
            { resource: 'git://github.com/me/web', ref: 'q/g1', title: 'g1', phase: 0, phaseLabel: 'phase2', source: 'quest' },
        ],
        leases: { 'git://github.com/me/app#lib/': 'q/rel-app-1_5_0/t2' },
        activity: [
            { at: '2026-12-17T07:00:00Z', kind: 'branch', text: 'create app release/1.5.0' },
            { at: '2026-12-17T08:10:00Z', kind: 'todo', quest: 'q', group: 'q/m1', text: 'todoChanged q/t1' },
            { at: '2026-12-17T08:00:00Z', kind: 'notify', text: 'Notify done-ph2' },
        ],
        reviewLimits: ['q/g1'],
        conflicts: [{ repository: 'app', branch: 'release/1.5.0', detail: 'lib/a.dart' }],
        staleLeases: [{ resource: 'git://github.com/me/web', holder: 'other/work', renewedAt: '2026-12-17T06:00:00Z' }],
        asks: [{ id: 'ask1', title: 'Which phase?', run: 'rel-app-1_5_0' }],
    };
}
