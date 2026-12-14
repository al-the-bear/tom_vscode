/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
/**
 * The review setting at its levels and ensureReviewTodo (07_cex9; services/reviewTodos.ts) with memory ports, and the
 * loop entering a group (services/queuedProcessService.ts).
 *
 *   RVT-1 the levels as a run reads them: the group's own value, the release todo in the chain, the run, the quest,
 *         the workspace; a release todo's group reviewed by default, a single todo not
 *   RVT-2 a process's `settings.review` applied at its run's level while its item runs and restored after it
 *   RVT-3 ensureReviewTodo: added once, last before a merge todo; a generated wrapper not reviewed; a hold member (a
 *         group of another quest in the release) not reviewed by the owner, reviewed by its own quest
 *   RVT-4 the loop asks for the review todo when it enters a group, before it reads the group's walk order, once
 *   RVT-5 a generated wrapper takes over its todo's review flag (08_cex14, utils/pseudoWrappers.ts): on with the todo's
 *         `review` (the built-in review todo added as the wrapper's last member), on with the run's `review`, off with
 *         nothing set and with the todo's `no_review`
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { ensureReviewTodo, resolveReviewFor, type FoundTodo, type ReviewPorts } from '../reviewTodos';
import { ProcessSettingsRuntime } from '../processSettingsRuntime';
import { QueuedProcessService, type ProcessTodoRecord } from '../queuedProcessService';
import { selectProcess, validateProcessDefinition, type ProcessDefinition, type ProcessState } from '../../utils/processDefinition';
import { positionToYaml } from '../../utils/processStateYaml';
import { positionKey } from '../../utils/queuedProcessRunner';
import { planWrapper } from '../../utils/pseudoWrappers';

type Rec = Record<string, unknown> & { id: string };

function ports(todos: Record<string, Rec[]>, levels: { run?: string; quest?: string; workspace?: string } = {}, runtime?: ProcessSettingsRuntime) {
    const store = new Map(Object.entries(todos).map(([q, list]) => [q, new Map(list.map((t) => [t.id, { ...t }]))]));
    const created: Array<[string, Rec]> = [];
    const find = (quest: string, ref: string): FoundTodo | undefined => {
        const slash = ref.indexOf('/');
        const [q, id] = slash > 0 ? [ref.slice(0, slash), ref.slice(slash + 1)] : [quest, ref];
        const r = store.get(q)?.get(id);
        return r ? { quest: q, record: r as never } : undefined;
    };
    const p: ReviewPorts = {
        find,
        releaseOf: (quest, id) => {
            for (const [q, list] of store) {
                for (const t of list.values()) {
                    if (t.group_kind !== 'release') { continue; }
                    const members = (t.comprised_of as string[] | undefined) ?? [];
                    if (members.some((m) => m === id || m === `${quest}/${id}`) || (t.id === id && q === quest)) { return { quest: q, record: t as never }; }
                }
            }
            return undefined;
        },
        runValue: () => levels.run,
        processValue: (run) => runtime?.value(run, 'review'),
        questValue: () => levels.quest,
        workspaceValue: () => levels.workspace,
        dateCode: () => 'alkk',
        create: (quest, todo) => { store.get(quest)!.set(String(todo.id), todo as Rec); created.push([quest, todo as Rec]); },
        setMembers: (quest, groupId, members) => { store.get(quest)!.get(groupId)!.comprised_of = members; },
    };
    return { p, store, created };
}

const RELEASE: Record<string, Rec[]> = {
    q: [
        { id: 'rel', status: 'group', group_kind: 'release', comprised_of: ['g1', 't3', 'p/pg'] },
        { id: 'g1', status: 'group', comprised_of: ['t1', 't2', 'merge_x-g1'] },
        { id: 't1', status: 'completed' }, { id: 't2', status: 'not-started' }, { id: 'merge_x-g1', status: 'not-started', tags: ['merge'] },
        { id: 't3', status: 'not-started' },
        { id: 'w1', status: 'group', generated: true, comprised_of: ['t9'] }, { id: 't9', status: 'not-started' },
        { id: 'lone', status: 'group', comprised_of: ['l1'] }, { id: 'l1', status: 'not-started' },
    ],
    p: [{ id: 'pg', status: 'group', comprised_of: ['p1'] }, { id: 'p1', status: 'not-started' }],
};

describe('the review todo', () => {
    test('RVT-1: the levels', () => {
        const { p } = ports(RELEASE);
        assert.deepEqual(resolveReviewFor(p, 'q', 'g1', 'r1'), { review: true, source: 'built-in' }, 'a release todo\'s group');
        assert.deepEqual(resolveReviewFor(p, 'q', 't3', 'r1'), { review: false, source: 'built-in' }, 'a single todo');
        assert.deepEqual(resolveReviewFor(p, 'q', 'lone', 'r1'), { review: false, source: 'built-in' }, 'a group of no release');
        const withLevels = (over: Record<string, Rec[]>, levels: Record<string, string> = {}) => ports({ ...RELEASE, ...over }, levels).p;
        assert.deepEqual(resolveReviewFor(withLevels({}, { workspace: 'review' }), 'q', 'lone', 'r1'), { review: true, source: 'workspace' });
        assert.deepEqual(resolveReviewFor(withLevels({}, { workspace: 'review', quest: 'no_review' }), 'q', 'lone', 'r1'), { review: false, source: 'quest' });
        assert.deepEqual(resolveReviewFor(withLevels({}, { quest: 'no_review', run: 'review' }), 'q', 'lone', 'r1'), { review: true, source: 'run' });
        const q2 = RELEASE.q.map((t) => (t.id === 'rel' ? { ...t, review: 'no_review' } : t.id === 't3' ? { ...t, review: 'review' } : t));
        assert.deepEqual(resolveReviewFor(withLevels({ q: q2 }, { run: 'review' }), 'q', 'g1', 'r1'), { review: false, source: 'release' }, 'the release todo over the run');
        assert.deepEqual(resolveReviewFor(withLevels({ q: q2 }), 'q', 't3', 'r1'), { review: true, source: 'todo' }, 'the todo over the release');
        const q3 = q2.map((t) => (t.id === 'g1' ? { ...t, review: 'review' } : t));
        assert.deepEqual(resolveReviewFor(withLevels({ q: q3 }), 'q', 'g1', 'r1'), { review: true, source: 'group' }, 'the group over its release');
    });

    test('RVT-2: a process run\'s value applied and restored', () => {
        const runtime = new ProcessSettingsRuntime();
        const log: string[] = [];
        runtime.register('review', { apply: (run, v) => { log.push(`apply ${run} ${String(v)}`); }, restore: (run, rest) => { log.push(`restore ${run} ${String(rest)}`); } });
        const { p } = ports(RELEASE, { run: 'review' }, runtime);
        assert.deepEqual(resolveReviewFor(p, 'q', 'lone', 'r1'), { review: true, source: 'run' });
        runtime.apply('r1', 'item-1', 'own_review', { review: 'no_review' });
        assert.deepEqual(resolveReviewFor(p, 'q', 'lone', 'r1'), { review: false, source: 'process' }, 'while the item runs');
        assert.deepEqual(resolveReviewFor(p, 'q', 'lone', 'r2'), { review: true, source: 'run' }, 'another run is not touched');
        runtime.restore('r1', 'item-1');
        assert.deepEqual(resolveReviewFor(p, 'q', 'lone', 'r1'), { review: true, source: 'run' }, 'after it');
        assert.deepEqual(log, ['apply r1 no_review', 'restore r1 undefined']);
    });

    test('RVT-3: ensureReviewTodo', () => {
        const { p, store, created } = ports(RELEASE);
        const first = ensureReviewTodo(p, 'q', 'g1', 'r1');
        assert.equal(first.action, 'add');
        assert.deepEqual(store.get('q')!.get('g1')!.comprised_of, ['t1', 't2', 't3_alkk-review1-g1', 'merge_x-g1'], 'last, before the merge todo');
        assert.equal(created[0][1].review_round, 1);
        assert.deepEqual(ensureReviewTodo(p, 'q', 'g1', 'r1'), { action: 'none', why: 'the group has the open review todo t3_alkk-review1-g1', setting: { review: true, source: 'built-in' }, group: 'q/g1' }, 'once');
        assert.equal(created.length, 1);
        const wrapper = ensureReviewTodo(p, 'q', 'w1', 'r1');
        assert.equal(wrapper.action, 'none', 'a generated wrapper is not reviewed by default');
        const owner = ensureReviewTodo(p, 'q', 'p/pg', 'r1');
        assert.match((owner as { why: string }).why, /held by the quest p/, 'the owner does not review a hold member');
        assert.deepEqual(store.get('p')!.get('pg')!.comprised_of, ['p1']);
        const own = ports(RELEASE, { quest: 'review' });
        assert.equal(ensureReviewTodo(own.p, 'p', 'pg', 'r1').action, 'add', 'the quest that runs it reviews it');
    });

    test('RVT-4: the loop entering a group', () => {
        const def = (raw: Record<string, unknown>): ProcessDefinition => validateProcessDefinition(raw).definition!;
        const TODO_MAIN = def({ id: 'todo_main', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'One.' }] }] });
        const GROUP_MAIN = def({ id: 'group_main', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_main' } }] }] });
        const defs = new Map([TODO_MAIN, GROUP_MAIN].map((d) => [d.id, d]));
        const level: ProcessState = { ...selectProcess(GROUP_MAIN), phase: 'a', step: 'todos', substep: '' };
        const store = new Map<string, ProcessTodoRecord>([
            ['g', { quest: 'q', id: 'g', status: 'group', entries: [{ process: 'group_main', position: positionToYaml([level], { queuedBy: 'p1' }) }] }],
        ]);
        const events: string[] = [];
        const service = new QueuedProcessService({
            definition: (id) => defs.get(id), definitions: () => defs,
            readTodo: (quest, id) => (quest === 'q' ? store.get(id) : undefined),
            writeEntries: () => undefined,
            walkOrder: (ref) => { events.push(`order ${ref}`); return { members: [], dependencyNotes: [] } as never; },
            todosWithEntries: () => [], now: () => new Date('2026-12-11T10:00:00Z'),
            ensureReviewTodo: (quest, ref, run) => { events.push(`review ${quest} ${ref} ${run}`); },
        });
        const item = { id: 'p1', status: 'sending', run: 'r1', process: { id: 'group_main', todo: 'g' } } as never;
        const loopInput = (service as unknown as { _loopInput(i: unknown, q: string, l: ProcessState[], p: unknown): unknown })._loopInput.bind(service);
        loopInput(item, 'q', [level], { status: 'running', prompts: 0, levels: [] });
        assert.deepEqual(events, ['review q q/g r1', 'order q/g'], 'the review todo first, then the order that includes it');
        events.length = 0;
        loopInput(item, 'q', [level], { status: 'running', prompts: 0, levels: [], loops: { [positionKey(level)]: { finished: {}, iterations: 1 } } });
        assert.deepEqual(events, ['order q/g'], 'a loop already under way does not ask again');
    });

    test('RVT-5: a generated wrapper takes over its todo\'s review flag', () => {
        const groupMain = { id: 'group_main', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_main' } }] }] } as unknown as ProcessDefinition;
        /** The quest with `solo` (its own `review` flag, if any) wrapped as planWrapper files it. */
        const wrapped = (flag?: string): { todos: Record<string, Rec[]>; wrapper: string } => {
            const solo: Rec = { id: 'solo', status: 'not-started', ...(flag ? { review: flag } : {}) };
            const plan = planWrapper(groupMain, { quest: 'q', id: 'solo', status: 'not-started', ...(flag ? { reviewFlag: flag } : {}) }, 'alll');
            assert.equal(plan.kind, 'wrap');
            const wrapper = (plan as Extract<typeof plan, { kind: 'wrap' }>).wrapper;
            return { todos: { q: [{ ...wrapper } as unknown as Rec, solo] }, wrapper: wrapper.id };
        };
        // The todo's own `review`: on, and the review todo becomes the wrapper's last member.
        const own = wrapped('review');
        const r = ports(own.todos);
        assert.deepEqual(resolveReviewFor(r.p, 'q', own.wrapper, 'r1'), { review: true, source: 'group' });
        const added = ensureReviewTodo(r.p, 'q', own.wrapper, 'r1');
        assert.equal(added.action, 'add');
        const members = r.store.get('q')!.get(own.wrapper)!.comprised_of as string[];
        assert.equal(members.length, 2);
        assert.equal(members[0], 'solo');
        assert.match(members[1], /review/, 'the built-in review todo, last');
        // The run's `review` applies to a wrapper without a flag.
        const plain = wrapped();
        assert.deepEqual(resolveReviewFor(ports(plain.todos, { run: 'review' }).p, 'q', plain.wrapper, 'r1'), { review: true, source: 'run' });
        // Nothing set: the built-in default keeps a generated wrapper unreviewed; no review todo.
        const none = ports(plain.todos);
        assert.deepEqual(resolveReviewFor(none.p, 'q', plain.wrapper, 'r1'), { review: false, source: 'built-in' });
        assert.equal(ensureReviewTodo(none.p, 'q', plain.wrapper, 'r1').action, 'none');
        assert.equal(none.created.length, 0);
        // The todo's own `no_review` wins over a run that reviews.
        const off = wrapped('no_review');
        assert.deepEqual(resolveReviewFor(ports(off.todos, { run: 'review' }).p, 'q', off.wrapper, 'r1'), { review: false, source: 'group' });
    });
});
