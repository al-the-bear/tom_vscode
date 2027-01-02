/**
 * Todos named from other quests (xqref1; src/utils/crossQuestTodos.ts): the heartbeat's coverage of a window's queue
 * items, the markers a quest's todos get from the other quests' todo files, partner placements and the other windows'
 * queues, and the conflict check before queueing here. The example is the issue's: tom_uam's dependency group, held in
 * tom_core's todo file as a reference entry and walked by tom_core's `default` run.
 *
 *   XQ-1 the coverage a window publishes: every unfinished item with the todos it names, qualified `<quest>/<id>` —
 *        a TODO / GROUP item's walk, a `<prefix>*` walk, `todoIdPattern`, the todo running now, a process item's
 *        todo; its run, status and what it waits for; sent items and items naming no todo left out
 *   XQ-2 the markers: a `ref` entry, `comprised_of`, `blocked_by`, `dependencies` of another quest and a partner
 *        placement, each naming the quest, how and its todo; the members of a referenced group (and theirs) through
 *        the group; own references and other quests' own todos give none
 *   XQ-3 where it is queued: another quest's item over its reference entry covers the group and every member, with
 *        the item's run, state and wait; the running member named; a prefix walk of this quest's ids and a
 *        qualified todo pattern cover theirs; a window of this quest, a dead window and a finished item count for
 *        nothing; a todo only referenced has a marker without a queue state
 *   XQ-4 the conflict check before queueing here: a group, one of its members or a walk including one is covered by
 *        the other quest's item (named once); a todo no other quest queues has none; the texts
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    crossQuestConflicts, crossQuestMarkers, crossQuestConflictText, crossQuestMarkerText, queueCoverageOf,
    type CrossQuestWindow,
} from '../crossQuestTodos.js';

const GROUP = 'uamdep100_1_alßi-dep-1-group';
const UAM = [
    { id: GROUP, status: 'group', comprised_of: ['uamoidc1_x', 'uamdep100_15_alßi-dep-14-change', 'sub_grp'] },
    { id: 'uamoidc1_x', status: 'not-started' },
    { id: 'uamdep100_15_alßi-dep-14-change', status: 'in-progress' },
    { id: 'sub_grp', status: 'group', comprised_of: ['deep1_y'] },
    { id: 'deep1_y', status: 'not-started' },
    { id: 'lone1_z', status: 'not-started' },
    { id: 'own1_a', status: 'not-started', blocked_by: ['lone1_z'] },
    { id: 'ww3_p', status: 'not-started' }, { id: 'ww4_q', status: 'not-started' },
];
const OTHERS = [
    { quest: 'tom_core', todos: [
        { id: GROUP, ref: `tom_uam/${GROUP}` },
        { id: 'core1_b', status: 'not-started', blocked_by: ['tom_uam/lone1_z', 'core2_c'] },
        { id: 'core2_c', status: 'not-started' },
    ] },
    { quest: 'tom_forge', todos: [
        { id: 'fg1_grp', status: 'group', comprised_of: ['tom_uam/ww3_p', 'fg2_d'] },
        { id: 'fg2_d', status: 'not-started', dependencies: ['tom_uam/ww4_q'] },
    ] },
];
const coreWindow = (items: ReturnType<typeof queueCoverageOf>, extra: Partial<CrossQuestWindow> = {}): CrossQuestWindow => ({ windowId: 'wc', quest: 'tom_core', alive: true, items, ...extra });

describe('todos named from other quests', () => {
    test('XQ-1: the coverage a window publishes', () => {
        const items = queueCoverageOf([
            { id: 'i1', status: 'todo-blocked', run: 'default', repeatCount: `group:tom_core/${GROUP}`, repeatTodoId: 'tom_uam/uamdep100_15_alßi-dep-14-change', processHold: { kind: 'lease-wait', text: 'waits for tom_uam' } },
            { id: 'i2', status: 'pending', run: 'r2', repeatCount: 'ww*', processRun: { run: 'r9' } },
            { id: 'i3', status: 'staged', todoIdPattern: 'core1_b, tom_uam/lone1_z' },
            { id: 'i4', status: 'sending', run: 'rel', process: { id: 'tom_specs', todo: 'tom_uam/x' }, waitingFor: { reason: 'pub.dev limit', until: 't' } },
            { id: 'i5', status: 'sent', repeatCount: 'todo:tom_core/core1_b' },
            { id: 'i6', status: 'pending', originalText: 'a plain prompt' },
        ], 'tom_core');
        assert.deepEqual(items, [
            { id: 'i1', run: 'default', status: 'todo-blocked', refs: [`tom_core/${GROUP}`], current: 'tom_uam/uamdep100_15_alßi-dep-14-change', waits: 'lease-wait: waits for tom_uam' },
            { id: 'i2', run: 'r9', status: 'pending', refs: [], prefixes: ['tom_core/ww'] },
            { id: 'i3', run: 'default', status: 'staged', refs: ['tom_core/core1_b', 'tom_uam/lone1_z'] },
            { id: 'i4', run: 'rel', status: 'sending', refs: ['tom_uam/x'], waits: 'waits: pub.dev limit' },
        ]);
    });

    test('XQ-2: the markers', () => {
        const m = crossQuestMarkers('tom_uam', UAM, OTHERS, [{ member: 'lone1_z', partner: 'tom_forge' }], []);
        assert.deepEqual(m.get(GROUP)?.from, [{ quest: 'tom_core', how: 'ref', todo: GROUP }]);
        assert.deepEqual(m.get('uamoidc1_x')?.from, [{ quest: 'tom_core', how: 'member', todo: GROUP, via: GROUP }], 'a member, through its group');
        assert.deepEqual(m.get('deep1_y')?.from, [{ quest: 'tom_core', how: 'member', todo: GROUP, via: 'sub_grp' }], 'a member of a member group');
        assert.deepEqual(m.get('lone1_z')?.from, [{ quest: 'tom_core', how: 'blocked_by', todo: 'core1_b' }, { quest: 'tom_forge', how: 'placement', todo: 'lone1_z' }]);
        assert.deepEqual(m.get('ww3_p')?.from, [{ quest: 'tom_forge', how: 'comprised_of', todo: 'fg1_grp' }]);
        assert.deepEqual(m.get('ww4_q')?.from, [{ quest: 'tom_forge', how: 'dependencies', todo: 'fg2_d' }]);
        assert.equal(m.get('own1_a'), undefined, 'its own blocked_by names no other quest');
        assert.deepEqual(m.get(GROUP)?.queued, [], 'referenced, not queued');
        assert.equal(crossQuestMarkerText(m.get(GROUP)!), 'Named from tom_core (reference entry)');
        assert.equal(crossQuestMarkerText(m.get('uamoidc1_x')!), `Named from tom_core (member of ${GROUP})`);
    });

    test('XQ-3: where it is queued', () => {
        const walk = queueCoverageOf([{ id: 'i1', status: 'todo-blocked', run: 'default', repeatCount: `group:tom_core/${GROUP}`, repeatTodoId: 'tom_uam/uamdep100_15_alßi-dep-14-change', processHold: { kind: 'lease-wait', text: 'waits for tom_uam' } }], 'tom_core');
        const windows: CrossQuestWindow[] = [
            coreWindow(walk),
            { windowId: 'wf', quest: 'tom_forge', alive: true, items: queueCoverageOf([{ id: 'f1', status: 'pending', run: 'r2', todoIdPattern: 'tom_uam/ww*' }, { id: 'f2', status: 'sent', todoIdPattern: 'tom_uam/lone1_z' }], 'tom_forge') },
            { windowId: 'wu', quest: 'tom_uam', alive: true, items: queueCoverageOf([{ id: 'u1', status: 'pending', repeatCount: 'lone*' }], 'tom_uam') },
            { windowId: 'wd', quest: 'tom_core', alive: false, items: queueCoverageOf([{ id: 'd1', status: 'pending', repeatCount: 'todo:tom_uam/lone1_z' }], 'tom_core') },
        ];
        const m = crossQuestMarkers('tom_uam', UAM, OTHERS, [], windows);
        const queued = { quest: 'tom_core', run: 'default', item: 'i1', status: 'todo-blocked', waits: 'lease-wait: waits for tom_uam' };
        assert.deepEqual(m.get(GROUP)?.queued, [queued], 'the reference entry\'s walk covers the group');
        for (const member of ['uamoidc1_x', 'sub_grp', 'deep1_y']) { assert.deepEqual(m.get(member)?.queued, [queued], member); }
        assert.deepEqual(m.get('uamdep100_15_alßi-dep-14-change')?.queued, [{ ...queued, running: true }], 'the member it runs now');
        assert.deepEqual(m.get('ww3_p')?.queued, [{ quest: 'tom_forge', run: 'r2', item: 'f1', status: 'pending' }], 'a qualified prefix pattern');
        assert.deepEqual(m.get('ww4_q')?.queued, [{ quest: 'tom_forge', run: 'r2', item: 'f1', status: 'pending' }]);
        assert.deepEqual(m.get('lone1_z')?.queued, [], 'this quest\'s own window, a dead window and a finished item count for nothing');
        assert.equal(crossQuestMarkerText(m.get(GROUP)!), 'Named from tom_core (reference entry) · queued in tom_core/default: item i1 TODO-BLOCKED (lease-wait: waits for tom_uam)');
        assert.match(crossQuestMarkerText(m.get('uamdep100_15_alßi-dep-14-change')!), /item i1 TODO-BLOCKED, running it now/);
        const only = coreWindow(queueCoverageOf([{ id: 'x', status: 'pending', repeatCount: 'todo:tom_uam/q_only' }], 'tom_core'));
        const alone = crossQuestMarkers('tom_uam', [{ id: 'q_only', status: 'not-started' }], [], [], [only]);
        assert.deepEqual(alone.get('q_only'), { from: [], queued: [{ quest: 'tom_core', run: 'default', item: 'x', status: 'pending' }] }, 'queued there without being referenced: the queue state alone');
    });

    test('XQ-4: the conflict check before queueing here', () => {
        const windows = [coreWindow(queueCoverageOf([{ id: 'i1', status: 'sending', run: 'default', repeatCount: `group:tom_core/${GROUP}` }], 'tom_core'))];
        const m = crossQuestMarkers('tom_uam', UAM, OTHERS, [], windows);
        const hit = [{ quest: 'tom_core', run: 'default', item: 'i1', status: 'sending' }];
        assert.deepEqual(crossQuestConflicts(m, UAM, { group: GROUP }), hit, 'the group');
        assert.deepEqual(crossQuestConflicts(m, UAM, { todos: ['deep1_y'] }), hit, 'one of its members');
        assert.deepEqual(crossQuestConflicts(m, UAM, { prefix: 'uamoidc' }), hit, 'a walk including a member');
        assert.deepEqual(crossQuestConflicts(m, UAM, { todos: ['lone1_z', 'own1_a'] }), [], 'nothing another quest queues');
        assert.equal(crossQuestConflictText(hit), 'Another quest already has it queued: tom_core/default item i1 (SENDING). Queueing it here starts a second walk over the same todos.');
    });
});
