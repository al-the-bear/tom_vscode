/**
 * Tests for the Agent SDK query input channel — when the extension may close
 * the CLI's stdin.
 *
 * Why this matters: the CLI reaches the extension's in-process MCP server
 * (every `tomAi_*` tool) over control messages whose RESPONSES travel back on
 * the CLI's stdin. With a string prompt the SDK closes stdin at the query's
 * first `result`, and two things make the CLI keep working after that:
 *
 *   - a background agent finishing → a continuation turn in the same process;
 *   - on resume, an orphan-summary notification about the previous process's
 *     background tasks, run as its own turn BEFORE the prompt (its stale
 *     result closed stdin before the prompt had started).
 *
 * Every `tomAi_*` call in such a turn failed in milliseconds with "The tool
 * call was interrupted before a result was received" (reproduced live with
 * SDK 0.3.282; 292 calls in the mbp transcripts). The channel therefore stays
 * open until the CLI reports `idle` after a result that answers OUR message.
 *
 * Coverage (IC-*):
 *   IC-1  messages() yields one user message carrying the channel's uuid.
 *   IC-2  a result answering our uuid, then idle → closes.
 *   IC-3  an idle after a result that does not answer us (orphan turn) does
 *         not close while the CLI starts running again.
 *   IC-4  a background continuation: result, more work, idle → closes only at idle.
 *   IC-5  an unanswered idle with nothing following closes after the grace period.
 *   IC-6  a CLI that emits no session-state events → closes at the answering result.
 *   IC-7  close() is idempotent, records the first reason and ends messages().
 *   IC-8  isChannelDeadToolResult recognises the SDK's interrupted-call text only.
 *   IC-9  a result with user_message_uuid (singular) also answers.
 *   IC-10 the transport uses the channel: stream prompt, env flag, observe, close.
 *   UP-1  push: the next message of the stream, with its own uuid; nothing after close.
 *   UP-2  the channel stays open until the pushed message is answered too; the pushed
 *         message's answer is the text of the result naming it (batched or on its own).
 *   UP-3  closing before a pushed message is answered rejects its answer, naming why.
 *   UP-4  a push while the CLI is idle restarts the grace period: running again keeps the channel open,
 *         and a CLI that does not run for it lets the channel close.
 *   UP-5  the transport registers the running query's channel under its session (liveInputSession) and
 *         removes it at the end; the handler passes the send's session, none for an isolated send.
 *
 * Background tasks that outlive the model's turn (BG-*): a background Bash
 * does not hold the turn open, so the CLI goes idle while it runs; closing
 * there dropped its result. The channel waits while the CLI lists the task —
 * silent or not — at most the background-wait limit (vscimpb56).
 *   BG-1  idle after the answer with a live task waits; it closes at the idle
 *         after the follow-up turn; the wait is reported, and its end.
 *   BG-2  ambient tasks (watchers) do not hold the channel open.
 *   BG-3  tasks finishing while idle with no follow-up turn → closes after grace.
 *   BG-4  a silent task (a waiter loop: no output, no progress) is waited for until the
 *         CLI stops listing it — no progress rule abandons it.
 *   BG-5  the limit closes the channel (`background-wait-limit`) and names what still runs.
 *   BG-6  the waiting state: since, the limit and the tasks with their command (from the
 *         Bash call) and output file; a shrinking set is reported; none once it ends.
 *   BG-7  limit 0: no wait; what it leaves running is reported and kept for the answer.
 *   BG-8  background_tasks_changed replaces the set; it is not merged.
 *   BG-9  describeInputChannelEvent says what is waited for, the limit, the end, and that
 *         a task left running delivers nothing to the turn.
 *   BG-10 the transport passes the limit and the waiting state, ends the answer with the
 *         still-running hint, and guards queue runs (utils/agentSdkQueueRun.ts).
 *   BG-11 the user's choices (vscimpb57): Wait without limit (the limit no longer ends it),
 *         Keep waiting (the limit again from now), Stop waiting (closes now, naming what still
 *         runs, reason `stopped`); no-ops when not waiting; the transport hands them to the queue
 *         and gives the hint its reason.
 *
 * Pure module — no `vscode`, no SDK — so it runs directly under `node --test`.
 */

// The SDK's message fields are its snake_case wire format and cannot be renamed.
/* eslint-disable @typescript-eslint/naming-convention */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    QueryInputChannel,
    isChannelDeadToolResult,
    describeInputChannelEvent,
    SESSION_STATE_EVENTS_ENV,
} from '../agent-sdk-input-channel';

const UUID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';

const running = { type: 'system', subtype: 'session_state_changed', state: 'running' };
const idle = { type: 'system', subtype: 'session_state_changed', state: 'idle' };
const resultFor = (uuids?: string[]) => ({
    type: 'result',
    subtype: 'success',
    ...(uuids ? { user_message_uuid: uuids[uuids.length - 1], user_message_uuids: uuids } : {}),
});
const assistant = { type: 'assistant', message: { content: [] } };

async function firstMessage(ch: QueryInputChannel) {
    const it = ch.messages()[Symbol.asyncIterator]();
    const first = await it.next();
    return { it, first };
}

describe('QueryInputChannel', () => {
    test('IC-1: yields one user message carrying the channel uuid', async () => {
        const ch = new QueryInputChannel('hello', { uuid: UUID });
        const { it, first } = await firstMessage(ch);
        assert.equal(first.done, false);
        assert.deepEqual(first.value, {
            type: 'user',
            uuid: UUID,
            message: { role: 'user', content: 'hello' },
            parent_tool_use_id: null,
            session_id: '',
        });
        ch.close('test');
        assert.equal((await it.next()).done, true);
    });

    test('UP-1: a pushed message is the next one in the stream', async () => {
        const ch = new QueryInputChannel('first', { uuid: UUID });
        const { it } = await firstMessage(ch);
        const pending = it.next();
        const pushed = ch.push('an update');
        assert.ok(pushed);
        const second = await pending;
        assert.equal(second.done, false);
        assert.deepEqual(second.value?.message, { role: 'user', content: 'an update' });
        assert.equal(second.value?.uuid, pushed.uuid);
        assert.notEqual(pushed.uuid, UUID);
        ch.close('test');
        assert.equal((await it.next()).done, true);
        assert.equal(ch.push('too late'), undefined, 'a closed channel takes nothing');
    });

    test('UP-2: open until the pushed message is answered; its answer is its result', async () => {
        for (const batched of [true, false]) {
            const ch = new QueryInputChannel('first', { uuid: UUID });
            const pushed = ch.push('an update')!;
            ch.observe(running);
            if (batched) {
                ch.observe({ ...resultFor([UUID, pushed.uuid]), result: 'both answered' });
            } else {
                ch.observe({ ...resultFor([UUID]), result: 'first answered' });
                ch.observe(idle);
                assert.equal(ch.closed, false, 'the update is not answered yet');
                ch.observe(running);
                ch.observe({ ...resultFor([pushed.uuid]), result: 'update answered' });
            }
            ch.observe(idle);
            assert.equal(ch.closed, true);
            assert.equal(await pushed.answer, batched ? 'both answered' : 'update answered');
        }
    });

    test('UP-3: closed before the update was answered', async () => {
        const ch = new QueryInputChannel('first', { uuid: UUID });
        const pushed = ch.push('an update')!;
        ch.close('cancelled');
        await assert.rejects(pushed.answer, /ended before it answered this update \(cancelled\)/);
    });

    test('UP-4: a push in the idle grace period keeps the channel open', async () => {
        const ch = new QueryInputChannel('first', { uuid: UUID, graceMs: 30 });
        ch.observe(running);
        ch.observe(idle);
        const pushed = ch.push('an update')!;
        ch.observe(running);
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(ch.closed, false, 'running again cleared the grace timer');
        ch.observe({ ...resultFor([UUID, pushed.uuid]), result: 'ok' });
        ch.observe(idle);
        assert.equal(ch.closed, true);
        const quiet = new QueryInputChannel('first', { uuid: UUID, graceMs: 30 });
        quiet.observe(running);
        quiet.observe({ ...resultFor([UUID]), result: 'ok' });
        quiet.observe({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't', task_type: 'bash', description: 'b' }] });
        quiet.observe(idle);
        const ignored = quiet.push('an update')!;
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(quiet.closed, true, 'a CLI that does not run for the update lets the channel close');
        await assert.rejects(ignored.answer);
        quiet.close('test');
    });

    test('IC-2: a result answering our uuid, then idle → closes', () => {
        const ch = new QueryInputChannel('p', { uuid: UUID });
        ch.observe(running);
        ch.observe(assistant);
        ch.observe(resultFor([UUID]));
        assert.equal(ch.closed, false, 'the result alone must not close: the CLI may still continue');
        ch.observe(idle);
        assert.equal(ch.closed, true);
        assert.equal(ch.closeReason, 'idle-after-answer');
    });

    test('IC-3: the orphan turn on resume does not close the channel', () => {
        const ch = new QueryInputChannel('p', { uuid: UUID, graceMs: 50 });
        ch.observe(running);
        ch.observe(resultFor()); // orphan-summary turn: no client uuid
        ch.observe(idle);
        ch.observe(running); // our prompt starts
        assert.equal(ch.closed, false);
        ch.observe(resultFor([OTHER])); // some other message's result
        ch.observe(idle);
        ch.observe(running);
        assert.equal(ch.closed, false);
        ch.observe(resultFor([OTHER, UUID]));
        ch.observe(idle);
        assert.equal(ch.closed, true);
        assert.equal(ch.closeReason, 'idle-after-answer');
    });

    test('IC-4: a background continuation keeps the channel open until idle', () => {
        const ch = new QueryInputChannel('p', { uuid: UUID });
        ch.observe(running);
        ch.observe(resultFor([UUID])); // the model ended its turn: "WAITING"
        ch.observe(assistant); // background agent finished → continuation turn
        ch.observe(resultFor()); // continuation's result (meta turn, no uuid)
        assert.equal(ch.closed, false);
        ch.observe(idle);
        assert.equal(ch.closed, true);
    });

    test('IC-5: an unanswered idle with nothing following closes after the grace period', async () => {
        const ch = new QueryInputChannel('p', { uuid: UUID, graceMs: 20 });
        ch.observe(running);
        ch.observe(resultFor()); // a CLI that never stamps uuids
        ch.observe(idle);
        assert.equal(ch.closed, false);
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(ch.closed, true);
        assert.equal(ch.closeReason, 'idle-unanswered-timeout');
    });

    test('IC-5-B: running after an unanswered idle cancels the grace timer', async () => {
        const ch = new QueryInputChannel('p', { uuid: UUID, graceMs: 20 });
        ch.observe(running);
        ch.observe(idle);
        ch.observe(running);
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(ch.closed, false);
        ch.close('test');
    });

    test('IC-6: without session-state events it closes at the answering result', () => {
        const ch = new QueryInputChannel('p', { uuid: UUID });
        ch.observe(assistant);
        ch.observe(resultFor([UUID]));
        assert.equal(ch.closed, true);
        assert.equal(ch.closeReason, 'result-without-session-state');
    });

    test('IC-7: close() is idempotent, keeps the first reason and ends messages()', async () => {
        const ch = new QueryInputChannel('p', { uuid: UUID });
        const { it } = await firstMessage(ch);
        const next = it.next();
        ch.close('cancelled');
        ch.close('later');
        assert.equal(ch.closeReason, 'cancelled');
        assert.equal((await next).done, true);
        ch.observe(idle); // observing after close is harmless
        assert.equal(ch.closeReason, 'cancelled');
    });

    test('IC-9: a singular user_message_uuid also answers', () => {
        const ch = new QueryInputChannel('p', { uuid: UUID });
        ch.observe(running);
        ch.observe({ type: 'result', subtype: 'success', user_message_uuid: UUID });
        ch.observe(idle);
        assert.equal(ch.closed, true);
    });

    test('a generated uuid is a v4 UUID', () => {
        const ch = new QueryInputChannel('p');
        assert.match(ch.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        ch.close('test');
    });
});

describe('isChannelDeadToolResult (IC-8)', () => {
    test('matches the SDK interrupted-call text', () => {
        assert.equal(isChannelDeadToolResult(
            'The tool call was interrupted before a result was received. It may or may not have completed on the server — verify before assuming it did.',
        ), true);
    });
    test('does not match a long result that merely quotes it', () => {
        const quoted = `log excerpt:\n${'x'.repeat(600)}\nThe tool call was interrupted before a result was received.`;
        assert.equal(isChannelDeadToolResult(quoted), false);
    });
    test('does not match ordinary results', () => {
        assert.equal(isChannelDeadToolResult('{"ok":true}'), false);
        assert.equal(isChannelDeadToolResult(''), false);
    });
});

describe('agent-sdk-transport wiring (IC-10)', () => {
    // out/services/__tests__ -> project root is three levels up.
    const src = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'agent-sdk-transport.ts'), 'utf-8');

    test('the query prompt is the channel stream, never the raw text', () => {
        assert.match(src, /sdk\.query\(\{\s*prompt:\s*input\.messages\(\)/);
    });
    test('the CLI is asked to emit session-state events', () => {
        // The inherited environment is the agent environment (agentenv1: the login shell's PATH laid over the window's).
        assert.match(src, /env:\s*\{\s*\.\.\.\(await agentSpawnEnv\(\)\),\s*\[SESSION_STATE_EVENTS_ENV\]:\s*'1'\s*\}/);
        assert.equal(SESSION_STATE_EVENTS_ENV, 'CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS');
    });
    test('every stream message is observed, and the channel closes on cancel and at the end', () => {
        assert.match(src, /input\.observe\(msg\)/);
        assert.match(src, /input\.close\('cancelled'\)/);
        assert.match(src, /finally\s*\{\s*input\.close\('stream-ended'\)/);
    });
    test('UP-5: the running query takes updates under its session', () => {
        assert.match(src, /registerLiveQuery\(params\.liveInputSession, input\)/);
        assert.match(src, /input\.close\('stream-ended'\);\s*unregisterLive\?\.\(\);/);
        const handler = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'anthropic-handler.ts'), 'utf-8');
        assert.match(handler, /options\.isolated \? \{\} : \{ liveInputSession: options\.sessionKey \?\? DEFAULT_AGENT_SDK_SESSION_KEY \}/);
    });
});

describe('QueryInputChannel — background tasks outliving the turn (BG-*)', () => {
    const bgChanged = (tasks: { task_id: string; task_type?: string; description?: string; ambient?: boolean }[]) => ({
        type: 'system',
        subtype: 'background_tasks_changed',
        tasks: tasks.map((t) => ({ task_type: 'local_bash', description: `task ${t.task_id}`, ...t })),
    });
    const bashCall = (toolUseId: string, command: string) => ({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: toolUseId, name: 'Bash', input: { command, run_in_background: true } }] },
    });
    const bashStarted = (taskId: string, path: string, toolUseId = 'tu') => ({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, // The Bash tool's wording, verbatim, sentence-final period included
        // (SDK 0.3.282): the path must not take that period with it.
        content: `Command running in background with ID: ${taskId}. Output is being written to: ${path}.` }] },
    });
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    type Ev = { kind: string; tasks?: { taskId: string; outputFile?: string; command?: string }[]; limitMs?: number };

    /** Our turn: running, a background Bash started, our result, idle. */
    function turnWithBackgroundBash(ch: QueryInputChannel, taskId = 'b1', path = '/tmp/tasks/b1.output', command = 'until [ -f done ]; do sleep 5; done') {
        ch.observe(running);
        ch.observe(bashCall(`tu-${taskId}`, command));
        ch.observe(bgChanged([{ task_id: taskId }]));
        ch.observe(bashStarted(taskId, path, `tu-${taskId}`));
        ch.observe(resultFor([UUID]));
        ch.observe(idle);
    }

    test('BG-1: waits at idle while a task is live, closes after the follow-up turn', () => {
        const events: Ev[] = [];
        const ch = new QueryInputChannel('p', { uuid: UUID, backgroundLimitMs: 60_000, onEvent: (e) => events.push(e) });
        turnWithBackgroundBash(ch);
        assert.equal(ch.closed, false, 'a live background task must keep stdin open');
        ch.observe(bgChanged([]));
        ch.observe(running); // the CLI runs the follow-up turn on the notification
        ch.observe(resultFor());
        ch.observe(idle);
        assert.equal(ch.closed, true);
        assert.equal(ch.closeReason, 'idle-after-answer');
        assert.deepEqual(events.map((e) => e.kind), ['waiting', 'done']);
        assert.deepEqual(events[0].tasks?.map((t) => [t.taskId, t.outputFile]), [['b1', '/tmp/tasks/b1.output']]);
        assert.deepEqual(ch.stillRunningAtClose, [], 'nothing was left running');
    });

    test('BG-2: ambient tasks do not hold the channel open', () => {
        const ch = new QueryInputChannel('p', { uuid: UUID, backgroundLimitMs: 60_000 });
        ch.observe(running);
        ch.observe(bgChanged([{ task_id: 'w1', task_type: 'monitor', ambient: true }]));
        ch.observe(resultFor([UUID]));
        ch.observe(idle);
        assert.equal(ch.closed, true);
    });

    test('BG-3: tasks finishing while idle with no follow-up turn close after the grace period', async () => {
        const ch = new QueryInputChannel('p', { uuid: UUID, backgroundLimitMs: 60_000, graceMs: 20 });
        turnWithBackgroundBash(ch);
        ch.observe(bgChanged([]));
        assert.equal(ch.closed, false);
        await wait(60);
        assert.equal(ch.closeReason, 'background-done');
    });

    test('BG-4: a silent task is waited for until the CLI stops listing it', async () => {
        // The d4rt case (2026-11-11): a waiter loop printed nothing for hours and was dropped by the
        // progress rule while the run it waited for went on. Alive is "listed", not "printing".
        const events: Ev[] = [];
        const ch = new QueryInputChannel('p', { uuid: UUID, backgroundLimitMs: 5_000, onEvent: (e) => events.push(e) });
        turnWithBackgroundBash(ch);
        await wait(120);
        assert.equal(ch.closed, false, 'no output, no progress: still waited for');
        assert.deepEqual(events.map((e) => e.kind), ['waiting']);
        ch.observe(bgChanged([]));
        ch.observe(running);
        ch.observe(resultFor());
        ch.observe(idle);
        assert.equal(ch.closeReason, 'idle-after-answer');
    });

    test('BG-5: the limit closes the channel and names what still runs', async () => {
        const events: Ev[] = [];
        const ch = new QueryInputChannel('p', { uuid: UUID, backgroundLimitMs: 40, onEvent: (e) => events.push(e) });
        turnWithBackgroundBash(ch);
        await wait(100);
        assert.equal(ch.closeReason, 'background-wait-limit');
        assert.deepEqual(events.map((e) => e.kind), ['waiting', 'limit']);
        assert.equal(events[1].limitMs, 40);
        assert.deepEqual(ch.stillRunningAtClose.map((t) => [t.taskId, t.command]), [['b1', 'until [ -f done ]; do sleep 5; done']]);
        assert.equal(ch.backgroundLimit, 40);
    });

    test('BG-6: the waiting state', () => {
        const events: Ev[] = [];
        const ch = new QueryInputChannel('p', { uuid: UUID, backgroundLimitMs: 60_000, onEvent: (e) => events.push(e) });
        assert.equal(ch.backgroundWait(), undefined, 'not waiting yet');
        ch.observe(running);
        ch.observe(bashCall('tu-1', 'npm test'));
        ch.observe(bashCall('tu-2', 'sleep 600'));
        ch.observe(bgChanged([{ task_id: 'b1' }, { task_id: 'b2' }]));
        ch.observe(bashStarted('b1', '/tmp/b1.out', 'tu-1'));
        ch.observe(bashStarted('b2', '/tmp/b2.out', 'tu-2'));
        ch.observe(resultFor([UUID]));
        const before = Date.now();
        ch.observe(idle);
        const state = ch.backgroundWait();
        assert.ok(state && state.since >= before - 5, 'since when');
        assert.equal(state?.limitMs, 60_000);
        assert.deepEqual(state?.tasks.map((t) => [t.taskId, t.command, t.outputFile]), [['b1', 'npm test', '/tmp/b1.out'], ['b2', 'sleep 600', '/tmp/b2.out']]);
        ch.observe(bgChanged([{ task_id: 'b2' }]));
        assert.deepEqual(events.map((e) => e.kind), ['waiting', 'changed']);
        assert.deepEqual(events[1].tasks?.map((t) => t.taskId), ['b2']);
        ch.observe(bgChanged([]));
        assert.equal(ch.backgroundWait(), undefined, 'the wait is over');
        ch.close('test');
    });

    test('BG-7: limit 0 does not wait and keeps what it left running for the answer', () => {
        const events: Ev[] = [];
        const ch = new QueryInputChannel('p', { uuid: UUID, backgroundLimitMs: 0, onEvent: (e) => events.push(e) });
        turnWithBackgroundBash(ch);
        assert.equal(ch.closeReason, 'idle-after-answer');
        assert.deepEqual(events.map((e) => e.kind), ['abandoned']);
        assert.deepEqual(events[0].tasks?.map((t) => t.taskId), ['b1']);
        assert.deepEqual(ch.stillRunningAtClose.map((t) => t.taskId), ['b1']);
    });

    test('BG-8: background_tasks_changed replaces the set', () => {
        const ch = new QueryInputChannel('p', { uuid: UUID, backgroundLimitMs: 60_000 });
        ch.observe(running);
        ch.observe(bgChanged([{ task_id: 'b1' }, { task_id: 'b2' }]));
        ch.observe(bgChanged([{ task_id: 'b2' }]));
        assert.deepEqual(ch.liveBackgroundTasks().map((t) => t.taskId), ['b2']);
        ch.observe(bgChanged([]));
        ch.observe(resultFor([UUID]));
        ch.observe(idle);
        assert.equal(ch.closed, true);
    });

    test('the default limit is 6 hours', () => {
        const ch = new QueryInputChannel('p', { uuid: UUID });
        assert.equal(ch.backgroundLimit, 6 * 60 * 60_000);
        ch.close('test');
    });
});

describe('describeInputChannelEvent (BG-9)', () => {
    const task = { taskId: 'b1', taskType: 'local_bash', description: 'run the suites' };
    test('waiting names the tasks and the limit', () => {
        const text = describeInputChannelEvent({ kind: 'waiting', tasks: [task], limitMs: 6 * 60 * 60_000 });
        assert.match(text, /Waiting for 1 background task/);
        assert.match(text, /run the suites \[b1\]/);
        assert.match(text, /while the CLI lists them/);
        assert.match(text, /after 6 h/);
    });
    test('changed and done', () => {
        assert.match(describeInputChannelEvent({ kind: 'changed', tasks: [task] }), /Still waiting for 1 background task: run the suites/);
        assert.match(describeInputChannelEvent({ kind: 'done' }), /has ended/);
    });
    test('limit and abandoned say the result will not be delivered', () => {
        assert.match(describeInputChannelEvent({ kind: 'limit', tasks: [task], limitMs: 90 * 60_000 }), /after 1 h 30 min \(the background-wait limit\).*will not be delivered/s);
        assert.match(describeInputChannelEvent({ kind: 'abandoned', tasks: [task, { ...task, taskId: 'b2' }] }), /2 background tasks.*limit is 0.*will not be delivered/s);
    });
});

describe('agent-sdk-transport background-wait wiring (BG-10)', () => {
    const src = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'agent-sdk-transport.ts'), 'utf-8');
    const handler = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'anthropic-handler.ts'), 'utf-8');
    test('the limit reaches the channel; the handler resolves it (item, profile, 6 h)', () => {
        assert.match(src, /backgroundLimitMs: params\.backgroundLimitMs/);
        assert.match(handler, /backgroundLimitMs: resolveBackgroundWaitLimitMinutes\(options\.backgroundWaitLimitMinutes, profile\.backgroundWaitLimitMinutes\) \* 60_000/);
        assert.doesNotMatch(src, /maxBackgroundWaitMinutes|progressOf/);
    });
    test('each event reaches the tool log, the live trail and the waiting state; the answer gets the hint', () => {
        assert.match(src, /describeInputChannelEvent\(/);
        assert.match(src, /appendNotice\(/);
        assert.match(src, /onBackgroundWait\?\.\(backgroundWaitStateOf\(input\.backgroundWait\(\)\)\)/);
        assert.match(src, /lastText \+= stillRunningHint\(stillRunning\.map\(taskWorkItem\)/);
    });
    test('a queue run is guarded: detach hook, Monitor disallowed, no command streams', () => {
        assert.match(handler, /queueRun: options\.source === 'queue'/);
        assert.match(src, /params\.queueRun === true \? queueRunTools\(tools\) : tools/);
        // The detach guard, and the soft interrupt's hold for Claude Code's built-ins (vscimpb112).
        // Bound to the send's context like every SDK callback (qr5).
        assert.match(src, /hooks: bindHooks\(withSoftInterruptHold\(withDetachGuard\(/);
        assert.match(src, /disallowedTools: \[\.\.\.QUEUE_RUN_DISALLOWED_BUILT_INS\]/);
    });
});

describe("QueryInputChannel — the user's choices while it waits (BG-11)", () => {
    const bgChanged = (ids: string[]) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: ids.map((id) => ({ task_id: id, task_type: 'local_bash', description: `task ${id}` })) });
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    function waitingChannel(limitMs: number, events: Array<{ kind: string }>) {
        const ch = new QueryInputChannel('p', { uuid: UUID, backgroundLimitMs: limitMs, onEvent: (e) => events.push(e) });
        ch.observe(running);
        ch.observe(bgChanged(['b1']));
        ch.observe(resultFor([UUID]));
        ch.observe(idle);
        return ch;
    }

    test('Wait without limit: the limit no longer ends the wait', async () => {
        const events: Array<{ kind: string }> = [];
        const ch = waitingChannel(60, events);
        ch.waitWithoutLimit();
        assert.equal(ch.backgroundWait()?.unlimited, true);
        await wait(120);
        assert.equal(ch.closed, false, 'past the limit, still waiting');
        assert.deepEqual(events.map((e) => e.kind), ['waiting', 'limit-changed']);
        // A follow-up turn while the task still runs does not start a new wait (nor a new limit).
        ch.observe(running);
        ch.observe(resultFor());
        ch.observe(idle);
        assert.equal(ch.backgroundWait()?.unlimited, true);
        ch.observe(bgChanged([]));
        ch.close('test');
    });

    test('Keep waiting: the limit again from now', async () => {
        const events: Array<{ kind: string }> = [];
        const ch = waitingChannel(100, events);
        const first = ch.backgroundWait()!;
        await wait(70);
        ch.keepWaiting();
        const again = ch.backgroundWait()!;
        assert.ok(again.limitFrom > first.limitFrom, 'the limit counts from now');
        assert.equal(again.since, first.since, 'the wait itself still began then');
        await wait(60);
        assert.equal(ch.closed, false, 'the old limit has passed, the new one not');
        await wait(80);
        assert.equal(ch.closeReason, 'background-wait-limit');
        assert.equal(ch.stillRunningReason, 'limit');
    });

    test('Stop waiting: closes now, naming what still runs', () => {
        const events: Array<{ kind: string; tasks?: Array<{ taskId: string }> }> = [];
        const ch = waitingChannel(60_000, events);
        ch.stopWaiting();
        assert.equal(ch.closeReason, 'background-wait-stopped');
        assert.equal(ch.stillRunningReason, 'stopped');
        assert.deepEqual(ch.stillRunningAtClose.map((t) => t.taskId), ['b1']);
        assert.deepEqual(events.map((e) => e.kind), ['waiting', 'stopped']);
        assert.match(describeInputChannelEvent(events[1] as never), /Stopped waiting \(your choice\)/);
    });

    test('not waiting: the choices do nothing', () => {
        const ch = new QueryInputChannel('p', { uuid: UUID });
        ch.waitWithoutLimit();
        ch.keepWaiting();
        ch.stopWaiting();
        assert.equal(ch.closed, false);
        ch.close('test');
    });

    test('the transport hands the choices to the queue and gives the hint its reason', () => {
        const src = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'agent-sdk-transport.ts'), 'utf-8');
        assert.match(src, /onBackgroundWaitControl\?\.\(\{\s*waitWithoutLimit: \(\) => input\.waitWithoutLimit\(\),\s*keepWaiting: \(\) => input\.keepWaiting\(\),\s*stop: \(\) => input\.stopWaiting\(\),/);
        assert.match(src, /stillRunningHint\(stillRunning\.map\(taskWorkItem\), input\.backgroundLimit \/ 60_000, input\.stillRunningReason\)/);
        assert.match(src, /backgroundLeft: true as const/);
    });
});
