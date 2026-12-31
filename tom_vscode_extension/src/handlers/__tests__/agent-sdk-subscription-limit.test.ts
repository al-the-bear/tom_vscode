/**
 * A rejected subscription limit ends the Agent SDK turn instead of a retry that sleeps until the reset (rmcfollow9;
 * agent-sdk-transport.ts runAgentSdkQuery, utils/outOfBudget.ts SubscriptionLimitError).
 *
 *   ASL-1 the event case: a `rate_limit_event` rejecting `seven_day` with `resetsAt`, then the CLI's failure — the
 *         turn ends with a SubscriptionLimitError carrying the limit and the reset; no attempt is made again; the
 *         live trail says the queue stops the item
 *   ASL-2 the text case: no event, the failure text "rate_limit — You've hit your weekly limit · resets 12pm
 *         (Europe/Madrid)" — the same error, the reset parsed from the text
 *   ASL-3 a `five_hour` limit (the event, and the CLI's "You've hit your limit · resets …")
 *   ASL-4 an `allowed_warning` event changes nothing: the turn answers
 *   ASL-5 a busy error (overloaded) is still retried in the turn, and answers
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261230_rmcfollow9_sdklimit-')));
const vscodeStub = installVscodeStub({ workspaceFolders: [tmpRoot] });
after(() => { vscodeStub.restore(); fs.rmSync(tmpRoot, { recursive: true, force: true }); });

import { runAgentSdkQuery, __setAgentSdkForTests, type AgentSdkSendParams } from '../agent-sdk-transport.js';
import { ToolTrail } from '../../services/tool-trail.js';
import { TrailService } from '../../services/trailService.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { SubscriptionLimitError } from '../../utils/outOfBudget.js';

TrailService.init({} as never);
TomAiConfiguration.init({} as never);

/* eslint-disable @typescript-eslint/naming-convention -- SDK wire messages are snake_case */

interface Attempt { messages: unknown[]; error?: Error }

function fakeSdk(attempts: Attempt[]) {
    const calls: Array<{ options: Record<string, unknown> }> = [];
    const sdk = {
        tool: () => ({}),
        createSdkMcpServer: () => ({}),
        query: (args: { prompt: unknown; options: Record<string, unknown> }) => {
            calls.push({ options: args.options });
            const script = attempts[Math.min(calls.length - 1, attempts.length - 1)];
            return (async function* () {
                for (const m of script.messages) { yield m; }
                if (script.error) { throw script.error; }
            })();
        },
    };
    return { sdk, calls };
}

const init = { type: 'system', subtype: 'init', session_id: 's-1' };
const answered: Attempt = {
    messages: [
        init,
        { type: 'assistant', session_id: 's-1', message: { content: [{ type: 'text', text: 'done' }] } },
        { type: 'result', subtype: 'success', session_id: 's-1', result: 'done', num_turns: 1 },
    ],
};
const event = (status: string, rateLimitType: string, resetsAt?: number) => ({ type: 'rate_limit_event', rate_limit_info: { status, rateLimitType, ...(resetsAt ? { resetsAt } : {}) } });

function params(retries: string[]): AgentSdkSendParams {
    return {
        configuration: { id: 'cfg', name: 'cfg', model: 'claude-test', maxTokens: 1000, maxRounds: 5 } as AgentSdkSendParams['configuration'],
        tools: [],
        systemPrompt: '',
        userText: 'do the thing',
        context: {
            requestApproval: async () => true,
            sessionApprovals: new Set(),
            toolTrail: new ToolTrail(),
            round: 1,
            questId: 'test_quest',
            windowId: 'win',
            requestId: 'req-1',
        },
        liveTrail: {
            appendThinking: () => undefined,
            appendAssistantText: () => undefined,
            beginToolCall: () => undefined,
            appendToolResult: () => undefined,
            appendRetry: (message) => { retries.push(message); },
            appendNotice: () => undefined,
            appendUsage: () => undefined,
        },
        retry: { maxAttempts: 3, buildContinuationPrompt: (e: string) => `continue after: ${e}` },
    };
}

async function limitOf(attempts: Attempt[]): Promise<{ error: SubscriptionLimitError; calls: number; retries: string[] }> {
    const { sdk, calls } = fakeSdk(attempts);
    __setAgentSdkForTests(sdk as never);
    const retries: string[] = [];
    const error = await runAgentSdkQuery(params(retries)).then(() => undefined, (e: unknown) => e);
    assert.ok(error instanceof SubscriptionLimitError, `a SubscriptionLimitError: ${String(error)}`);
    return { error, calls: calls.length, retries };
}

describe('a rejected subscription limit ends the turn (rmcfollow9)', () => {
    test('ASL-1: the event case', async () => {
        const resetsAt = Math.floor(Date.now() / 1000) + 30 * 60;
        const r = await limitOf([{ messages: [init, event('rejected', 'seven_day', resetsAt)], error: new Error('Claude Code process exited with code 1') }, answered]);
        assert.equal(r.error.subscriptionLimit.limitType, 'seven_day');
        assert.equal(r.error.subscriptionLimit.resetAtMs, resetsAt * 1000);
        assert.equal(r.calls, 1, 'no retry in the turn');
        assert.match(r.retries.join('\n'), /subscription weekly limit rejected \(resets .*\) — the turn ends; the queue stops the item \(no retry in the turn\)/);
        assert.match(r.error.message, /^\[subscription-limit type=seven_day resets=\d{4}-\d\d-\d\dT[0-9:.]+Z\]/, 'the marker for a wrapped error');
    });

    test('ASL-2: the text case', async () => {
        const r = await limitOf([{ messages: [init], error: new Error("rate_limit — You've hit your weekly limit · resets 12pm (Europe/Madrid) (Claude Code process exited with code 1)") }, answered]);
        assert.equal(r.error.subscriptionLimit.limitType, 'seven_day');
        assert.ok(r.error.subscriptionLimit.resetAtMs! > Date.now(), 'the next 12pm in Madrid');
        assert.match(String(r.error.subscriptionLimit.resetLabel), /12:00 PM/);
        assert.equal(r.error.subscriptionLimit.message, "You've hit your weekly limit · resets 12pm (Europe/Madrid)");
        assert.equal(r.calls, 1);
    });

    test('ASL-3: a five_hour limit', async () => {
        const fromEvent = await limitOf([{ messages: [init, event('rejected', 'five_hour', Math.floor(Date.now() / 1000) + 600)], error: new Error('exited') }, answered]);
        assert.equal(fromEvent.error.subscriptionLimit.limitType, 'five_hour');
        const fromText = await limitOf([{ messages: [init], error: new Error("You've hit your limit · resets 9:30pm (Europe/Andorra)") }, answered]);
        assert.equal(fromText.error.subscriptionLimit.limitType, 'five_hour');
        assert.ok(fromText.error.subscriptionLimit.resetAtMs);
    });

    test('ASL-4: an allowed_warning event changes nothing', async () => {
        const { sdk, calls } = fakeSdk([{ messages: [init, event('allowed_warning', 'seven_day', Math.floor(Date.now() / 1000) + 600), ...answered.messages.slice(1)] }]);
        __setAgentSdkForTests(sdk as never);
        const result = await runAgentSdkQuery(params([]));
        assert.equal(result.text, 'done');
        assert.equal(calls.length, 1);
    });

    test('ASL-5: a busy error is still retried in the turn', async () => {
        const { sdk, calls } = fakeSdk([{ messages: [init], error: new Error('529 Overloaded: overloaded_error') }, answered]);
        __setAgentSdkForTests(sdk as never);
        const retries: string[] = [];
        const result = await runAgentSdkQuery(params(retries));
        assert.equal(result.text, 'done');
        assert.equal(calls.length, 2, 'retried');
        assert.doesNotMatch(retries.join('\n'), /subscription/);
    });
});
