/**
 * tomAi_sendItemToQuest (src/tools/send-to-quest-tools.ts) against a fake access.
 *
 *   SQ-1 refused: no quest, an unknown quest, this window's own quest, an unknown profile, a session the target does
 *        not have (naming the sessions there are), session and newSession together, a newSession with neither base nor name, whose base
 *        is missing, whose name is taken or malformed, whose lifetime or profile is unknown; nothing is delivered then
 *   SQ-2 delivered: the inbox item holds what the sender said and who sent it; `targetRunning` and the windows follow
 *        the live heartbeats; the file goes to a running window's workspace, else the quest's own; a fresh new session (a
 *        name, no base)
 *   SQ-3 the tool is a write tool with the inputs the todo names (`todo` / `group`: TODO and GROUP items, vscimpb127)
 *   SQ-10 the queue place: `position` end / top / next goes with the inbox item (qaactions1)
 *   SQ-4 runs (vscimpb71): `run` queues the item in that run of the target, `doneNotificationQuest` /
 *        `doneNotificationRun` say where its notification goes; an unknown run or quest is refused; the sender's run
 *        travels with it
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { SEND_ITEM_TO_QUEST_TOOL, sendItemToQuestImpl, type QuestSendAccess, type TargetWindow } from '../send-to-quest-tools.js';
import { parseInboxItem, serializeInboxItem, type InboxItem } from '../../utils/questInbox.js';
import type { SessionRecord } from '../../utils/agentSdkSessions.js';
import { withTiming } from './_timing.js';

function fakeAccess(opts: { windows?: TargetWindow[]; sessions?: SessionRecord[] } = {}) {
    const delivered: Array<{ workspace: string; item: InboxItem }> = [];
    const access: QuestSendAccess = {
        currentQuest: () => 'vscode_extension',
        currentRun: () => 'collab',
        runExists: (q, run) => run === 'default' || (q === 'tom_uam' && run === 'review') || (q === 'vscode_extension' && run === 'collab'),
        questExists: (q) => ['vscode_extension', 'tom_uam'].includes(q),
        profileExists: (id) => ['opus-direct', 'haiku-sdk'].includes(id),
        listSessions: () => opts.sessions ?? [{ name: 'prep', mode: 'continue' }, { name: 'walk', mode: 'per-prompt' }],
        liveWindows: () => opts.windows ?? [],
        sender: () => ({ windowId: 'me_1234', host: 'mbp' }),
        deliver: (workspace, item) => { delivered.push({ workspace, item }); return `/q/${workspace}.inbox.queue.yaml`; },
        now: () => new Date('2026-10-27T12:00:00.000Z'),
    };
    return { access, delivered };
}

async function call(access: QuestSendAccess, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    return JSON.parse(await sendItemToQuestImpl(access, input as never));
}

describe('tomAi_sendItemToQuest', () => {
    test('SQ-1: refusals', async () => {
        const cases: Array<[Record<string, unknown>, string]> = [
            [{ quest: '', text: 'x' }, 'invalidQuest'],
            [{ quest: 'nope', text: 'x' }, 'unknownQuest'],
            [{ quest: '../etc', text: 'x' }, 'unknownQuest'],
            [{ quest: 'vscode_extension', text: 'x' }, 'ownQuest'],
            [{ quest: 'tom_uam', text: 'x', anthropicProfileId: 'gone' }, 'unknownProfile'],
            [{ quest: 'tom_uam', text: 'x', session: 'missing' }, 'unknownSession'],
            [{ quest: 'tom_uam', text: 'x', session: 'walk', newSession: { basedOn: 'prep' } }, 'invalidSession'],
            [{ quest: 'tom_uam', text: 'x', newSession: { basedOn: 'missing' } }, 'unknownSession'],
            [{ quest: 'tom_uam', text: 'x', newSession: {} }, 'invalidSession'],
            [{ quest: 'tom_uam', text: 'x', newSession: { basedOn: 'prep', name: 'walk' } }, 'invalidSession'],
            [{ quest: 'tom_uam', text: 'x', newSession: { basedOn: 'prep', name: 'bad name' } }, 'invalidSession'],
            [{ quest: 'tom_uam', text: 'x', newSession: { basedOn: 'prep', lifetime: 'sometimes' } }, 'invalidSession'],
            [{ quest: 'tom_uam', text: 'x', newSession: { basedOn: 'prep', profile: 'gone' } }, 'unknownProfile'],
        ];
        for (const [input, code] of cases) {
            const { access, delivered } = fakeAccess();
            const r = await call(access, input);
            assert.equal(r.ok, false, JSON.stringify(input));
            assert.equal(r.code, code, JSON.stringify(input));
            assert.deepEqual(delivered, [], 'nothing delivered');
        }
        const { access } = fakeAccess();
        assert.deepEqual((await call(access, { quest: 'tom_uam', text: 'x', session: 'missing' })).sessions, ['prep', 'walk'],
            'the sessions there are');
        assert.equal((await call(access, { quest: 'tom_uam', text: '  ' })).ok, false, 'no text');
    });

    test('SQ-2: delivered', async () => {
        const quiet = fakeAccess();
        const r = await withTiming('tomAi_sendItemToQuest:typical', () => call(quiet.access, {
            quest: 'tom_uam', text: 'Do X', anthropicProfileId: 'opus-direct', doneNotificationPrompt: 'back: ${itemOutcome}',
            pauseAfter: true, newSession: { basedOn: 'prep', lifetime: 'per-iteration', profile: 'haiku-sdk' },
        }));
        assert.deepEqual(r, {
            ok: true,
            delivered: '/q/tom_uam.inbox.queue.yaml',
            targetRunning: false,
            targetWindows: [],
            note: 'No window of "tom_uam" is running; the item is queued when one starts.',
        });
        assert.deepEqual(quiet.delivered, [{
            workspace: 'tom_uam',
            item: {
                text: 'Do X',
                anthropicProfileId: 'opus-direct',
                doneNotificationPrompt: 'back: ${itemOutcome}',
                pauseAfter: true,
                newSession: { basedOn: 'prep', lifetime: 'per-iteration', profile: 'haiku-sdk' },
                from: { quest: 'vscode_extension', run: 'collab', windowId: 'me_1234', host: 'mbp', sentAt: '2026-10-27T12:00:00.000Z' },
            },
        }]);
        const running = fakeAccess({ windows: [{ windowId: 'w9', workspace: 'tom_uam_ws' }] });
        const r2 = await call(running.access, { quest: 'tom_uam', text: 'Hi', session: 'walk' });
        assert.equal(r2.targetRunning, true);
        // A fresh session (sendwhere1: a picker's New session… in another quest): a name, no base.
        const fresh = fakeAccess();
        assert.equal((await call(fresh.access, { quest: 'tom_uam', text: 'Hi', newSession: { name: 'side' } })).ok, true);
        assert.deepEqual((fresh.delivered[0] as { item: { newSession: unknown } }).item.newSession, { name: 'side' });
        assert.deepEqual(r2.targetWindows, [{ windowId: 'w9', workspace: 'tom_uam_ws' }]);
        assert.equal(running.delivered[0].workspace, 'tom_uam_ws', "the running window's workspace");
        assert.equal(running.delivered[0].item.session, 'walk');
    });

    test('SQ-3: the definition', () => {
        assert.equal(SEND_ITEM_TO_QUEST_TOOL.name, 'tomAi_sendItemToQuest');
        assert.equal(SEND_ITEM_TO_QUEST_TOOL.readOnly, false, 'a write tool: the MCP read-only floor does not serve it');
        const props = Object.keys((SEND_ITEM_TO_QUEST_TOOL.inputSchema as { properties: object }).properties);
        assert.deepEqual(props.sort(), ['anthropicProfileId', 'confirm', 'control', 'doneNotificationPrompt', 'doneNotificationQuest', 'doneNotificationRun',
            'group', 'guidelines', 'newSession', 'pauseAfter', 'position', 'process', 'quest', 'repeatCount', 'role', 'run', 'session', 'template', 'text', 'todo', 'todoIdPattern']);
    });

    test('SQ-4: runs and the notification\'s target', async () => {
        const f = fakeAccess();
        const r = await call(f.access, {
            quest: 'tom_uam', text: 'Review it', run: 'review',
            doneNotificationPrompt: 'done ${itemOutcome}', doneNotificationQuest: 'vscode_extension', doneNotificationRun: 'collab',
        });
        assert.equal(r.ok, true, JSON.stringify(r));
        const item = f.delivered[0].item;
        assert.equal(item.run, 'review');
        assert.equal(item.doneNotificationQuest, 'vscode_extension', 'back to the sender');
        assert.equal(item.doneNotificationRun, 'collab');
        assert.equal(item.from.run, 'collab', 'the sender\'s run');

        const refused = async (input: Record<string, unknown>, code: string, message: RegExp): Promise<void> => {
            const g = fakeAccess();
            const answer = await call(g.access, { quest: 'tom_uam', text: 'x', ...input });
            assert.equal(answer.ok, false, JSON.stringify(input));
            assert.equal(answer.code, code);
            assert.match(String(answer.error), message);
            assert.equal(g.delivered.length, 0, 'nothing delivered');
        };
        await refused({ run: 'nope' }, 'unknownRun', /has no process run "nope"/);
        await refused({ doneNotificationQuest: 'missing' }, 'unknownQuest', /no quest "missing" for the done notification/);
        await refused({ doneNotificationRun: 'collab' }, 'unknownRun', /"tom_uam" has no process run "collab" for the done notification/);
        await refused({ doneNotificationQuest: 'vscode_extension', doneNotificationRun: 'review' }, 'unknownRun', /"vscode_extension" has no process run "review"/);
    });

    test('SQ-5: a todo walk in a named run of the target (ww_a_collab-4)', async () => {
        const f = fakeAccess();
        const r = await call(f.access, { quest: 'tom_uam', text: 'Do ${repeatTodoId}', run: 'review', repeatCount: 'tsm_a*' });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(f.delivered[0].item.run, 'review');
        assert.equal(f.delivered[0].item.repeatCount, 'tsm_a*');
        assert.equal(f.delivered[0].item.todoIdPattern, undefined, 'the target derives it from the repeat count');
        const g = fakeAccess();
        assert.equal((await call(g.access, { quest: 'tom_uam', text: 'x', todoIdPattern: ' t1 , grp_* ', repeatCount: 2 })).ok, true);
        assert.equal(g.delivered[0].item.todoIdPattern, 't1,grp_*');
        assert.equal(g.delivered[0].item.repeatCount, 2);

        const refused = async (input: Record<string, unknown>, code: string, message: RegExp): Promise<void> => {
            const h = fakeAccess();
            const answer = await call(h.access, { quest: 'tom_uam', text: 'x', ...input });
            assert.equal(answer.ok, false, JSON.stringify(input));
            assert.equal(answer.code, code);
            assert.match(String(answer.error), message);
            assert.equal(h.delivered.length, 0, 'nothing delivered');
        };
        await refused({ repeatCount: 'tsm_a*', run: 'nope' }, 'unknownRun', /has no process run "nope"/);
        await refused({ repeatCount: 'tsm3*' }, 'invalidTodoPrefix', /ends in a digit/);
        await refused({ repeatCount: 0 }, 'invalidRepeatCount', /whole number/);
        await refused({ todoIdPattern: 'a b' }, 'invalidTodoPattern', /todo ids or/);
        await refused({ todoIdPattern: 'grp2*' }, 'invalidTodoPrefix', /ends in a digit/);
        const schema = SEND_ITEM_TO_QUEST_TOOL.inputSchema as { properties: Record<string, unknown> };
        assert.ok(schema.properties.repeatCount && schema.properties.todoIdPattern);
        assert.match(SEND_ITEM_TO_QUEST_TOOL.description, /todo walk there/);
    });
});

describe('TODO and GROUP items to another quest (vscimpb127)', () => {
    test('SQ-6: todo / group become the target quest\'s walk; unknown todos and non-groups are refused', async () => {
        const f = fakeAccess();
        const todos: Record<string, { id: string; status?: string; comprised_of?: string[] }> = {
            t1: { id: 't1', status: 'not-started' },
            g1: { id: 'g1', status: 'group', comprised_of: ['t1', 'vscode_extension/v9'] },
        };
        f.access.findTodo = (quest, id) => (quest === 'tom_uam' ? todos[id] : undefined);
        assert.equal((await call(f.access, { quest: 'tom_uam', text: 'x', todo: 't1' })).ok, true);
        assert.equal(f.delivered[0].item.repeatCount, 'todo:tom_uam/t1');
        assert.equal(f.delivered[0].item.todoIdPattern, 't1');
        assert.equal((await call(f.access, { quest: 'tom_uam', text: 'x', group: 'g1' })).ok, true);
        assert.equal(f.delivered[1].item.repeatCount, 'group:tom_uam/g1');
        assert.equal(f.delivered[1].item.todoIdPattern, 'g1,t1', 'another quest\'s member is not walked there');
        assert.equal((await call(f.access, { quest: 'tom_uam', text: 'x', todo: 'nope' })).code, 'unknownTodo');
        assert.equal((await call(f.access, { quest: 'tom_uam', text: 'x', group: 't1' })).code, 'notAGroup');
        assert.equal((await call(f.access, { quest: 'tom_uam', text: 'x', todo: 't1', repeatCount: 2 })).code, 'invalidTodoItem');
    });
});

describe('who queued it (vscimpb146)', () => {
    test('SQ-7: the calling agent\'s quest, run and session go with the item; none when unknown', async () => {
        const f = fakeAccess();
        f.access.callerQueuedBy = () => ({ quest: 'vscode_extension', run: 'collab', session: 'lead' });
        assert.equal((await call(f.access, { quest: 'tom_uam', text: 'Do X' })).ok, true);
        assert.deepEqual(f.delivered[0].item.queuedBy, { quest: 'vscode_extension', run: 'collab', session: 'lead' });
        const g = fakeAccess();
        await call(g.access, { quest: 'tom_uam', text: 'Do Y' });
        assert.equal(g.delivered[0].item.queuedBy, undefined);
    });
});

describe('control items to another quest (vscimpb187)', () => {
    test('SQ-8: the inbox item carries the control item; prompt fields beside it are refused', async () => {
        const f = fakeAccess();
        const r = await call(f.access, { quest: 'tom_uam', control: { kind: 'run-interrupt', run: 'review', hard: true }, run: 'review' });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(f.delivered[0].item.control, { kind: 'run-interrupt', run: 'review', hard: true });
        assert.match(f.delivered[0].item.text, /interrupt run review/, 'its queue text');
        for (const input of [
            { quest: 'tom_uam', control: { kind: 'silence' }, text: 'x' },
            { quest: 'tom_uam', control: { kind: 'notify', text: 'x' }, session: 'prep' },
            { quest: 'tom_uam', control: { kind: 'bogus' } },
        ]) {
            const g = fakeAccess();
            const refused = await call(g.access, input);
            assert.equal(refused.code, 'invalidControl', JSON.stringify(input));
            assert.deepEqual(g.delivered, []);
        }
        const schema = SEND_ITEM_TO_QUEST_TOOL.inputSchema as { properties: Record<string, unknown>; required: string[] };
        assert.ok(schema.properties.control);
        assert.deepEqual(schema.required, ['quest'], 'a control item has no text: the implementation asks for text otherwise');
    });

    test('SQ-9: the inbox file keeps the control item; a malformed one is refused', () => {
        const from = { quest: 'vscode_extension', windowId: 'me_1234', host: 'mbp', sentAt: '2026-12-02T10:00:00.000Z' };
        const text = serializeInboxItem({ text: '🔇 silence', control: { kind: 'silence', hard: true }, from });
        assert.match(text, /control:\n {2}kind: silence\n {2}hard: true/);
        const back = parseInboxItem(text);
        assert.ok(back.ok);
        assert.deepEqual(back.item.control, { kind: 'silence', hard: true });
        const bad = parseInboxItem(text.replace('kind: silence', 'kind: reboot'));
        assert.equal(bad.ok, false);
        assert.match(bad.ok ? '' : bad.error, /its control item/);
    });
});

describe('the queue place in the target quest (qaactions1)', () => {
    test('SQ-10: `position` end / top / next goes with the inbox item; anything else is refused', async () => {
        for (const position of ['top', 'next'] as const) {
            const { access, delivered } = fakeAccess();
            const r = await call(access, { quest: 'tom_uam', text: 'x', run: 'review', position });
            assert.equal(r.ok, true);
            assert.equal(delivered[0].item.position, position);
            assert.equal(delivered[0].item.run, 'review');
        }
        const end = fakeAccess();
        assert.equal((await call(end.access, { quest: 'tom_uam', text: 'x', position: 'end' })).ok, true);
        assert.equal(end.delivered[0].item.position, undefined, 'end is the queue\'s default place');
        const bad = fakeAccess();
        const r = await call(bad.access, { quest: 'tom_uam', text: 'x', position: 'middle' });
        assert.equal(r.code, 'invalidPosition');
        assert.equal(bad.delivered.length, 0);
        const schema = SEND_ITEM_TO_QUEST_TOOL.inputSchema as { properties: Record<string, { enum?: string[] }> };
        assert.deepEqual(schema.properties.position.enum, ['end', 'top', 'next']);
        // The inbox file keeps it.
        const from = { quest: 'vscode_extension', windowId: 'me_1234', host: 'mbp', sentAt: '2026-12-17T10:00:00.000Z' };
        const back = parseInboxItem(serializeInboxItem({ text: 'x', position: 'top', from }));
        assert.ok(back.ok && back.item.position === 'top');
    });
});
