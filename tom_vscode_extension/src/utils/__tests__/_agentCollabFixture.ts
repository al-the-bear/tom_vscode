/** AGENT COLLABORATION's fixture (10_cex1): a release group with two partner child groups and the `default` groups. */

import type { AgentCollabInput } from '../agentCollabView.js';
import type { Exchange } from '../../services/agentExchanges.js';
import type { ReleaseTodoView } from '../releaseTodoView.js';
import type { NotificationEvent } from '../notificationEvents.js';

const sup = (quest: string, run: string, role: string) => ({ quest, run, window: 'w1', session: `default@${run}`, since: '2026-12-17T08:00:00Z', role });

export function collabInput(): Omit<AgentCollabInput, 'selected'> {
    const x = (id: string, o: Partial<Exchange>): Exchange => ({
        id, kind: 'ask', from: { quest: 'q', run: 'dev' }, to: { quest: 'q', run: 'rel-app-1_5_0' }, group: 'app@1.5.0', groupQuest: 'q', text: 'Which phase?',
        urgent: false, createdAt: '2026-12-17T09:00:00Z', state: 'open', ...o,
    });
    const releaseState: ReleaseTodoView = {
        quest: 'q', releaseTodo: 'rel', release: 'app@1.5.0', product: 'app', process: { process: 'tom_specs', position: 'phase3 › review', completed: false },
        failures: [], overdue: [], findings: [],
        phaseTodos: [
            { ref: 'q/ph1', id: 'ph1', releasePhase: 'phase3', status: 'group', way: { way: 'manual' }, currentPhase: 0, handChanges: [],
                members: [{ ref: 'q/g1', quest: 'q', id: 'g1', where: 'walked', kind: 'group', status: 'completed', state: 'done', phase: 0 }, { ref: 'q/g2', quest: 'q', id: 'g2', where: 'walked', kind: 'group', status: 'in-progress', state: 'running', phase: 0 }] },
            { ref: 'q/ph2', id: 'ph2', releasePhase: 'phase4', status: 'group', way: { way: 'process', process: 'tom_specs_phase' }, currentPhase: 0, handChanges: [],
                hold: { verdict: 'wait', missing: ['core/c1'], text: 'core/c1 is not done' }, members: [] },
        ],
    };
    const event = (id: string, title: string, at: string): NotificationEvent => ({ id, type: 'agentCollab', at, windowId: 'w1', quest: 'q', run: 'default', who: { kind: 'agent' }, user: { kind: 'group', title } }) as NotificationEvent;
    return {
        groups: {
            format: 1,
            groups: [
                { quest: 'q', name: 'default', supervisor: sup('q', 'quest-master', 'quest_master') },
                { quest: 'q', name: 'app@1.5.0', supervisor: sup('q', 'rel-app-1_5_0', 'release_master') },
                { quest: 'core', name: 'app@1.5.0/core', parent: 'app@1.5.0', supervisor: sup('core', 'quest-master', 'quest_master') },
                { quest: 'uam', name: 'app@1.5.0/uam', parent: 'app@1.5.0' },
            ],
        },
        members: [
            { quest: 'q', run: 'dev', group: 'app@1.5.0' },
            { quest: 'q', run: 'docs', group: 'app@1.5.0' },
            { quest: 'q', run: 'chores', group: 'default' },
            { quest: 'core', run: 'work', group: 'app@1.5.0/core' },
        ],
        cardOf: (r) => (r.run === 'dev' ? { state: 'waiting for user', processItem: { position: 'phase3 › review' } } : r.run === 'docs' ? { state: 'running', detail: 'writing the guide' } : undefined),
        exchanges: [
            x('x1', { urgent: true }),
            x('x2', { kind: 'wait', text: 'Wait for my review', delivered: { how: 'queued', at: '2026-12-17T09:01:00Z' } }),
            x('x3', { kind: 'tell', from: { quest: 'q', run: 'docs' }, text: 'Guide written', state: 'answered', answer: { by: { quest: 'q', run: 'rel-app-1_5_0' }, text: 'ok', at: '2026-12-17T09:05:00Z' } }),
            x('x4', { group: 'default', text: 'Default question', from: { quest: 'q', run: 'chores' }, to: { quest: 'q', run: 'quest-master' } }),
        ],
        events: [event('e1', 'q/rel-app-1_5_0 supervises app@1.5.0', '2026-12-17T08:00:00Z'), event('e2', 'q/quest-master supervises default', '2026-12-17T07:00:00Z')],
        releaseState: (r) => (r === 'app@1.5.0' ? releaseState : undefined),
        notified: () => ['g1-ph1'],
        timing: () => ({ quietCheck: { lastAt: '2026-12-17T08:30:00Z', everyMinutes: 60 }, lastEvent: '2026-12-17T08:45:00Z' }),
        quests: ['q', 'core'],
    };
}
