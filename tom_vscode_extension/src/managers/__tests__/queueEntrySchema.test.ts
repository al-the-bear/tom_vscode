/**
 * The queue entry schema (`_ai/schemas/yaml/queue-entry.schema.json`, named in every `*.entry.queue.yaml` by its
 * yaml-language-server line) knows every key the queue writes (vscimpb113). Its `$defs/prompt`, the execution state,
 * most nested objects refuse keys they do not list, so an editor would mark a key the writer
 * added without a schema entry as an error.
 *
 *   QS-1 an entry written by the queue (`_queuedPromptToDoc`) from an item with EVERY field set — the fixture is a
 *        `Required<QueuedPrompt>` (and `Required<>` pre-prompt and follow-up), so a field added to the item type does
 *        not compile until the fixture sets it — validates against the schema after the YAML round trip the entry
 *        file goes through
 *   QS-2 a key the schema does not know fails the check: on a prompt, in its execution state, in a nested object
 *   QS-3 every status an item can have is in the schema's status enum
 */

/* eslint-disable @typescript-eslint/naming-convention -- the status names and queue-file keys as they are */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import Ajv from 'ajv';
import * as yaml from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { PromptQueueManager, type QueuedFollowUpPrompt, type QueuedPrePrompt, type QueuedPrompt, type QueuedPromptStatus } from '../promptQueueManager.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SCHEMA_FILE = path.resolve(EXT_ROOT, '..', '..', '..', '_ai', 'schemas', 'yaml', 'queue-entry.schema.json');

const AT = '2026-11-15T10:00:00.000Z';

const prePrompt: Required<QueuedPrePrompt> = {
    text: 'before', template: 'T', status: 'sent', repeatCount: 2, resolvedRepeatCount: 2, repeatIndex: 1,
    transport: 'anthropic', anthropicProfileId: 'p', anthropicConfigId: 'c', answerText: 'pre answer',
};

const followUp: Required<QueuedFollowUpPrompt> = {
    id: 'fu-1', originalText: 'after', template: 'T',
    repeatCount: 'count', resolvedRepeatCount: 3, repeatIndex: 0, createdAt: AT,
    transport: 'anthropic', anthropicProfileId: 'p', anthropicConfigId: 'c', answerText: 'fu answer',
};

/** An item with every field set: a new field of QueuedPrompt does not compile until it is set here. */
const ITEM: Required<QueuedPrompt> = {
    id: 'item-1', template: 'T', originalText: 'do ${repeatTodoId}', expandedText: 'do x1_a', status: 'sending', type: 'timed',
    timedEntryId: 'te-1', chatSource: 'panel', chatWindowId: 'w-1', fromChatPanel: 'anthropic', createdAt: AT, sentAt: AT, error: 'an error',
    promptOrigin: { run: 'r1', session: 'chat~fresh-1@r1', baseSession: 'chat@r1', fresh: true, profile: 'sdk', template: 't1', role: 'software_engineer', guidelines: { commit: 'per-group' }, mode: 'now', place: 'next' },
    itemProcess: { process: 'prompt_qa', mode: 'now' },
    prePrompts: [prePrompt], followUps: [followUp], followUpIndex: 1,
    repeatCount: 'x*', resolvedRepeatCount: 3, repeatIndex: 1, repeatTodoId: 'x1_a', repeatPrefix: 'pre', repeatSuffix: 'suf',
    templateRepeatCount: 2, templateRepeatIndex: 1,
    backgroundWaitLimitMinutes: 30,
    backgroundWait: { since: AT, limitMinutes: 30, limitFrom: AT, unlimited: true, items: [{ id: 'b1', kind: 'bash', description: 'build', command: 'make', outputFile: '/tmp/o' }] } as never,
    answerBackgroundLeft: true,
    waitingFor: { reason: 'pub.dev', details: 'limit', since: AT, until: AT },
    blockedOn: 'todo x2 waits for x1 (in-progress)',
    blockedTodo: 'x2',
    groupOpen: { group: 'g1', groups: ['q1/g1'], members: [{ id: 'x5', reason: 'blocked', detail: 'waits for x1' }, { id: 'x6', reason: 'user action' }], since: AT, attention: 'att-1' },
    groupOpenAccepted: true,
    holdPausedRun: true,
    holdLentAutoSend: true,
    skippedTodos: ['x3'],
    ignoreBlockTodos: ['x4'],
    waitMessages: [{ at: AT, into: 'waitFor', text: 'still there?', answer: 'yes', resumed: true }, { at: AT, into: 'background', text: 'status?' }],
    softInterrupt: { requestedAt: Date.parse(AT), heldAt: Date.parse(AT), kind: 'tool', tool: 'Bash', heldResult: 'ok' },
    turnSessionId: 'sid-1', interruptNote: true, heldConversationFile: '/q/held/item-1.conversation.json',
    resumeAfterWait: true, walkContinuations: 2, needsAttention: 'not completed', pauseAfter: true, sendBetween: true, yieldAfterIteration: true,
    transport: 'anthropic', anthropicProfileId: 'p', anthropicConfigId: 'c',
    session: 'work', sessionCreate: { basedOn: 'default', mode: 'per-prompt', profile: 'p' },
    role: 'reviewer',
    guidelines: { night_mode: 'on', language: 'remove' },
    runId: 'run-1', iterationSeq: 2,
    processRun: { quest: 'q1', state: { process: 'p', phase: 'a', step: 'b' } as never, proceedId: 'pr-1', level: 0, run: 'chg1' },
    run: 'chg1',
    processMove: { kind: 'proceed', level: 0, label: 'Proceed', to: 'phase/step' } as never,
    control: { kind: 'notify', text: 'done: ${itemTitle}', channel: 'telegram', urgency: 'warning', title: 'Q' },
    controlWait: 'waiting',
    controlUntil: '2026-12-03T03:00:00.000Z',
    controlOpenedAt: '2026-12-02T10:00:00.000Z',
    controlReachedAt: '2026-12-02T11:00:00.000Z',
    controlRequests: [{ id: 'mx1-1-0', file: '/g/windows/requests/_quest/q2/mx1-1-0.json', to: 'quest q2', sentAt: 1764939600000, reply: { ok: true, window: 'w-b', quest: 'q2', at: '2026-12-05T13:00:00Z' } }],
    controlReport: [{ to: 'quest q3', state: 'unknown' }, { to: 'w-c', state: 'confirmed', window: 'w-c', at: '2026-12-05T13:00:00Z' }],
    restartResume: true,
    processItem: true, reloadPrompt: { windowId: 'w-1' }, answerText: 'answer',
    sentPrompts: [{ label: 'Follow-up 1', sentAt: AT, promptRef: '0123456789abcdef0123', systemRef: 'abcdef0123456789abcd', promptChars: 5, systemChars: 12 }],
    lastDispatched: { kind: 'followUp', prePromptIndex: 0, followUpIndex: 0, walkStageIndex: 0, expandedText: 'after', transport: 'anthropic', anthropicProfileId: 'p', anthropicConfigId: 'c', iterationKey: 'k', dispatchedAt: AT },
    warning: { kind: 'rate_limit', message: 'slow down', at: AT },
    outOfBudget: { profileId: 'p', session: 's', message: 'no credit', at: AT } as never,
    budgetFallback: { fromProfileId: 'p', toProfileId: 'q' } as never,
    waitingUntil: AT, waitingResetLabel: '3pm (UTC)',
    subscriptionLimit: { profileId: 'p', profileName: 'P', model: 'm', session: 's', message: "You've hit your weekly limit", at: AT, limitType: 'seven_day', resetsAt: AT, resetLabel: '12:00', suggestedProfileId: 'q', atReset: true },
    waitingProfileId: 'p', waitingLimitType: 'seven_day', resumeAfterLimit: true,
    sendWait: { kind: 'rate_limit', until: AT, attempt: 2 },
    sendUsage: { totals: { input: 1, output: 2 }, stages: 1 } as never,
    retryAttempt: 2, retryUntil: AT, awaitingAnswer: true,
    inFlightRepetition: { stage: 'main', prevRepeatIndex: 0 } as never,
    todoClaim: { questId: 'q1', todoId: 'x1_a', priorStatus: 'not-started', claimedAt: AT, released: true } as never,
    todoChatRestore: { run: 'default', values: { todo: '', reviewer: 'bob' } },
    todoIdPattern: 'x*',
    queuedBy: { quest: 'q1', run: 'r1', session: 'work' },
    queuedByItem: 'q-0',
    keeperKind: 'read-in',
    gateJudge: { markerId: 'marker-1' },
    walkStage: { kind: 'group-start', quest: 'q', todo: 'g1' },
    guidelineNotes: ['todo t1: package tom_gone not found'],
    process: { id: 'todo_main', todo: 'q1/auto_x-x1_a', wraps: 'q1/x1_a', input: { kind: 'prompt', text: 'the text' } },
    workType: 'prompt_qa', workTypeCategory: 'chatPrompt', workTypeApplied: 'prompt_qa', processChoice: 'explicit',
    leaseWork: { held: [{ scope: 'item', holder: { machine: 'mbp', window: 'w-1', quest: 'q1', run: 'r1', item: 'i1', todo: 't1', group: null, feature: null }, resources: ['git://github.com/o/r#a/'], repositories: ['git://github.com/o/r'] }], notProtected: ['git://github.com/o/r#b/'], notCoordinated: [], unknownPackages: ['x'], proceedAnyway: true, wait: { since: '2026-12-10T12:00:00Z', attempt: 1, text: 'waiting for leases: …' }, taken: ['item'], currentTodo: 't1', freeAfter: 't1' },
    branchWork: { preparedFor: 'todo:t1', plan: { kind: 'release', id: '1.2.0', release: 'app@1.2.0', endsWithUnit: false }, worktrees: { app: '/root/app@release-1.2.0' }, mergeItem: 'm1', mergeTodo: 'merge_x' },
    processProgress: {
        status: 'running', prompts: 2, levels: [{ process: 'todo_main', status: 'running', prompts: 2 }],
        started: { created: true, at: AT }, sent: { position: 'todo_main:a#1/s#1/#1', answer: 'answered' },
        inputSent: ['0:todo_main'], loops: { 'g:a#1/l#1/#1': { finished: { 'q1/x1_a': 'completed' }, iterations: 1, startMembers: 2, lastPhase: 0 } },
        judge: { position: 'todo_main:a#1/g#1/#1', status: 'queued', item: 'j-1' },
        history: [
            { kind: 'prompt', at: AT, position: 'todo_main:a#1/s#1/#1', todo: 'q1/x1_a', depth: 0, prompt: 'One.', answer: 'ok', items: [{ id: 'c-1', why: 'child' }] },
            { kind: 'decision', at: AT, position: 'todo_main:a#1/g#1/#1', todo: 'q1/x1_a', depth: 0, text: 'gate-passed' },
        ],
    },
    processHold: { kind: 'run-busy', text: 'the item p-2 runs', since: AT },
    processChild: { item: 'p-0', position: 'todo_main:a#1/s#1/#1' },
    processSettings: { run: 'r1', settings: { review: 'no_review', whatChanged: { finishedTodo: false } }, applied: ['whatChanged'], at: AT },
    message: true,
    agentMessage: { kind: 'event', from: 'extension', release: 'app@1.2.0', events: 2, data: [{ a: 1 }, { a: 2 }], body: 'two events' },
    walkStagesDone: { start: true, end: true, finished: ['t1'], review: true },
    walkStageRuns: [
        { kind: 'group-start', quest: 'q', todo: 'g1', text: 'start', at: AT, answerText: 'started', answeredAt: AT },
        { kind: 'review', quest: 'q', todo: 't1', text: 'review', at: AT, role: 'reviewer', session: 'reviewer@default' },
    ],
    walkStageActive: 1,
    startedAt: '2026-12-08T10:00:00.000Z',
    itemKind: 'prefix',
    groupSelection: { checked: ['x2_a'], unchecked: ['x3_a'] },
    pauseAtTodo: 'x3_a',
    walkedTodos: ['x1_a'],
    openAsk: { tool: 'tomAi_askUser', input: { questions: ['Which one?'], title: 'Pick' }, windowId: 'w1', startedAt: AT },
    repetitionAnswers: [{ key: 'x1_a', text: 'done', at: AT, backgroundLeft: true, continuations: 1, earlier: ['first'] }],
    doneNotificationPrompt: 'tell me', doneNotificationDisabled: true, doneNotificationQueuedFor: 'chg1', doneNotificationQuest: 'q2', doneNotificationRun: 'r2',
    doneNotificationPosted: { quest: 'q2', run: 'r2', file: 'f.yaml', waiting: true, at: AT },
    notificationOf: 'item-0',
    from: { quest: 'q0', run: 'r0', windowId: 'w-0', host: 'mbp', sentAt: AT },
    temporarySession: true,
    // Not written (runtime only, 08_cex13).
    releaseFailure: { phaseTodo: 'ph4', releaseTodo: 'rel1', way: 'manual', member: 'q1/g1' },
    // In memory only: the writer leaves it out.
    lastActivity: { line: 'tool tomAi_readFile', at: AT },
};

/** The entry file's document as the queue writes it, through the YAML round trip of `writeEntry`. */
function written(item: QueuedPrompt): Record<string, unknown> {
    const writer = (PromptQueueManager.prototype as unknown as { _queuedPromptToDoc(this: unknown, i: QueuedPrompt, q?: string, o?: number): unknown })._queuedPromptToDoc;
    const doc = writer.call(Object.create(PromptQueueManager.prototype), item, 'q1', 3);
    return yaml.parse(yaml.stringify(doc, { lineWidth: 120 })) as Record<string, unknown>;
}

function validator(t: { skip(msg: string): void }): ((doc: unknown) => string[]) | undefined {
    if (!fs.existsSync(SCHEMA_FILE)) { t.skip(`no _ai checkout (${SCHEMA_FILE})`); return undefined; }
    const ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false });
    const validate = ajv.compile(JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8')));
    return (doc) => (validate(doc) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}${e.params && 'additionalProperty' in e.params ? ` (${String(e.params.additionalProperty)})` : ''}`));
}

describe('the queue entry schema knows every key the queue writes', () => {
    test('QES-1: an entry with every field set validates', (t) => {
        const check = validator(t);
        if (!check) { return; }
        const doc = written(ITEM);
        const prompts = doc['prompt-queue'] as Array<Record<string, unknown>>;
        assert.deepEqual(prompts.map((p) => p.type), ['main', 'preprompt', 'followup'], 'a main prompt, a pre-prompt, a follow-up');
        // The fixture reaches the writer's optional branches (spot checks: a key of each kind).
        for (const key of ['soft-interrupt', 'background-wait', 'waiting-for', 'wait-messages', 'todo-claim', 'todo-chat-restore', 'repetition-answers', 'process-run', 'control', 'control-until', 'control-opened-at', 'restart-resume', 'reload-prompt', 'session', 'execution']) {
            assert.ok(key in prompts[0], `the main prompt carries ${key}`);
        }
        assert.ok('last-dispatched' in (prompts[0].execution as object));
        assert.deepEqual(check(doc), []);
        // The session as a bare name too (the other branch of its oneOf).
        assert.deepEqual(check(written({ ...ITEM, sessionCreate: undefined } as never)), []);
        // A control item of another kind (vscimpb187): its `control` as written validates too.
        const notify = written({ ...ITEM, processMove: undefined } as never);
        assert.deepEqual((notify['prompt-queue'] as Array<Record<string, unknown>>)[0].control, { kind: 'notify', text: 'done: ${itemTitle}', title: 'Q', channel: 'telegram', urgency: 'warning' });
        assert.deepEqual(check(notify), []);
        assert.deepEqual(check(written({ ...ITEM, processMove: undefined, control: { kind: 'run-interrupt', run: '*', hard: true } } as never)), []);
        // The kinds of vscimpb188, each with its fields.
        for (const control of [
            { kind: 'wait-todo', todo: 'q2/t1' }, { kind: 'wait-run', run: 'r2', quest: 'q2' }, { kind: 'wait-run', item: 'x' },
            { kind: 'barrier', name: 'phase2', count: 3 }, { kind: 'wait-time', at: '03:00' }, { kind: 'wait-time', minutes: 30 },
            { kind: 'wait-user', text: 'check', channel: 'telegram' }, { kind: 'set-variable', name: 'v', value: '', run: 'r2' },
            { kind: 'set-aspect', aspect: 'language', choice: 'de', quest: '*' }, { kind: 'night-mode', on: true }, { kind: 'proceed', run: 'r2' },
            { kind: 'heartbeat' }, { kind: 'send-to-quest', quest: 'q2', send: { text: 'hi', run: 'r1' } },
        ]) {
            assert.deepEqual(check(written({ ...ITEM, processMove: undefined, control } as never)), [], JSON.stringify(control));
        }
    });

    test('QES-2: a key the schema does not know fails', (t) => {
        const check = validator(t);
        if (!check) { return; }
        const withKey = (mutate: (doc: Record<string, unknown>) => void): string[] => {
            const doc = written(ITEM);
            mutate(doc);
            return check(doc);
        };
        const main = (doc: Record<string, unknown>): Record<string, unknown> => (doc['prompt-queue'] as Array<Record<string, unknown>>)[0];
        assert.match(withKey((d) => { main(d)['brand-new-field'] = 1; }).join('\n'), /\/prompt-queue\/0 must NOT have additional properties \(brand-new-field\)/);
        assert.match(withKey((d) => { (main(d).execution as Record<string, unknown>)['new-exec'] = 1; }).join('\n'), /execution must NOT have additional properties \(new-exec\)/);
        assert.match(withKey((d) => { (main(d)['soft-interrupt'] as Record<string, unknown>).extra = 1; }).join('\n'), /soft-interrupt must NOT have additional properties \(extra\)/);
        assert.match(withKey((d) => { (d['prompt-queue'] as Array<Record<string, unknown>>)[1]['pre-new'] = 1; }).join('\n'), /\/prompt-queue\/1 must NOT have additional properties \(pre-new\)/);
    });

    test('QES-3: every status', (t) => {
        const check = validator(t);
        if (!check) { return; }
        // A status added to the type and not to this record does not compile (the record must name each one).
        const all: Record<QueuedPromptStatus, true> = {
            staged: true, pending: true, sending: true, sent: true, error: true, waiting: true, retry: true,
            'decision-needed': true, 'todo-blocked': true, interrupted: true, chat: true, 'chat-sent': true,
        };
        for (const status of Object.keys(all) as QueuedPromptStatus[]) {
            assert.deepEqual(check(written({ ...ITEM, status })), [], status);
        }
    });
});
