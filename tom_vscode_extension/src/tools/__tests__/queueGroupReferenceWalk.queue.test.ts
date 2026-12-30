/**
 * A walk over a reference to another quest's group (refgroupwalk1) through the real queue and its dispatch; only the
 * transport is a stub, playing the agent. Quest q1 (the window's) holds reference entries to groups of quest q2.
 *
 *   GRW-1 a GROUP item over the reference walks the record's two members in q1's lane, one after the other, under
 *         the ids `q2/<id>`: the prompt carries each member's record, the claim reaches q2's file, the agent's status
 *         and notes land there, and q2's group completes once both members are done; q1's file keeps the reference
 *         as id and ref
 *   GRW-2 a member blocked in q2 holds the walk: the member before it runs, the blocked one is not sent; the queue
 *         editor's member list shows both as `q2/<id>` with their status and title from q2
 *   GRW-3 tomAi_acceptPartnerMember {action: "queue"} on a group pointer (q2 placed its group in q1) queues a GROUP
 *         item that has work, and the walk runs the group's members; the item names the pointer in its todo id
 *         pattern (the todo panel's queued mark)
 *   GRW-4 the process item's loop reads the same walk order through its live ports: the reference's members in q2
 *         walked under their q2 refs, a member of a third quest a hold member
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261230_refgroupwalk1_walks-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const OWNER = 'q2';
const QUESTS = path.join(WS, '_ai', 'quests');
const QDIR = path.join(QUESTS, QUEST);
const ODIR = path.join(QUESTS, OWNER);
for (const d of [QDIR, ODIR]) { fs.mkdirSync(d, { recursive: true }); }
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: [
    { id: 'dep_grp', ref: 'q2/dep_grp' },
    { id: 'blk_grp', ref: 'q2/blk_grp' },
    { id: 'pm_grp', ref: 'q2/pm_grp' },
    { id: 'loop_grp', ref: 'q2/loop_grp' },
] }));
fs.writeFileSync(path.join(ODIR, `todos.${OWNER}.todo.yaml`), YAML.stringify({ todos: [
    { id: 'dep_grp', title: 'the dependency group', description: 'x', status: 'group', comprised_of: ['dm1_x', 'dm2_x'] },
    { id: 'dm1_x', title: 'dependency change one', description: 'The first change. DONE WHEN done.', status: 'not-started' },
    { id: 'dm2_x', title: 'dependency change two', description: 'The second change. DONE WHEN done.', status: 'not-started' },
    { id: 'blk_grp', title: 'a group with a blocked member', description: 'x', status: 'group', comprised_of: ['bm1_x', 'bm2_x'] },
    { id: 'bm1_x', title: 'blocked group one', description: 'x', status: 'not-started' },
    { id: 'bm2_x', title: 'blocked group two', description: 'x', status: 'blocked', blocked_by: ['gate_x'] },
    { id: 'gate_x', title: 'the gate', description: 'x', status: 'not-started' },
    { id: 'pm_grp', title: 'the partner group', description: 'x', status: 'group', comprised_of: ['pm1_x', 'pm2_x'] },
    { id: 'pm1_x', title: 'partner member one', description: 'x', status: 'not-started' },
    { id: 'pm2_x', title: 'partner member two', description: 'x', status: 'not-started' },
    { id: 'loop_grp', title: 'the group a process loop walks', description: 'x', status: 'group', comprised_of: ['lm1_x', 'q3/third_x', 'lm2_x'] },
    { id: 'lm1_x', title: 'loop member one', description: 'x', status: 'not-started' },
    { id: 'lm2_x', title: 'loop member two', description: 'x', status: 'completed' },
] }));

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { updateTodo } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { todoWalkValue } from '../../utils/queueStep3Utils.js';
import { writePartnerPlacements } from '../../services/partnerPlacementsLive.js';
import { acceptPartnerMember } from '../../services/partnerMembers.js';
import { livePartnerMemberPorts } from '../partner-member-tools.js';
import { liveQueuedProcessPorts } from '../../services/queuedProcessLive.js';
import { settleQueue } from './_queueWait.js';

const subscriptions: Array<{ dispose(): void }> = [];
(function start(): void {
    const storage = path.join(SANDBOX, 'storage');
    fs.mkdirSync(storage, { recursive: true });
    const memento = (): unknown => {
        const values = new Map<string, unknown>();
        return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
    };
    const context = {
        subscriptions, extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file' },
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
        globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
        asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    } as never;
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
})();
after(() => {
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

const turns: Json[] = [];
let script: (opts: Json, n: number) => string = () => 'done';
handler.sendMessage = async (opts: Json) => {
    turns.push(opts);
    return { text: script(opts, turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const promptOf = (opts: Json): string => String(opts.userText ?? opts.prompt ?? opts.userMessage ?? opts.text ?? JSON.stringify(opts));
/** The member a turn walks, as the walk names it: `q2/<id>` (this file's walk prompt, or the GROUP prompt the tools queue). */
const walkedIn = (opts: Json): string | undefined => /^(?:walk|Do the quest todo) (q2\/\w+_x)/.exec(promptOf(opts))?.[1];
const fileOf = (dir: string, quest: string): Json[] => (YAML.parse(fs.readFileSync(path.join(dir, `todos.${quest}.todo.yaml`), 'utf8')) as Json).todos;
const inOwner = (id: string): Json => fileOf(ODIR, OWNER).find((t: Json) => t.id === id);

/** The agent: reads where it stands, then writes its status and notes into the record, in q2 (as the todo tools tell it). */
function agentCompletes(seenClaims: Record<string, string>): (opts: Json) => string {
    return (opts) => {
        const ref = walkedIn(opts);
        if (!ref) { return 'ok'; }
        const id = ref.slice(ref.indexOf('/') + 1);
        seenClaims[id] = String(inOwner(id).status);
        updateTodo(OWNER, id, { status: 'completed', notes: `done in ${QUEST}'s lane` } as never);
        return `did ${ref}`;
    };
}

function reset(): void {
    queue().autoSendEnabled = false;
    AskUserRegistry.instance.cancel('reset');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
}
async function run(repeatCount: string): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount, transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-refwalks', deferSend: true, initialStatus: 'pending' } as never);
    queue().autoSendEnabled = true;
    await settleQueue();
    return item;
}

describe('a walk over a reference to another quest\'s group', () => {
    test('GRW-1: the members run in this lane, their writes land in the owner\'s file', async () => {
        reset();
        const claims: Record<string, string> = {};
        script = agentCompletes(claims);
        const item = await run(todoWalkValue('group', QUEST, 'dep_grp'));
        assert.deepEqual(turns.map(walkedIn).filter(Boolean), ['q2/dm1_x', 'q2/dm2_x'], 'both members, one after the other');
        const first = turns.find((t) => walkedIn(t) === 'q2/dm1_x');
        assert.match(promptOf(first), /The first change\. DONE WHEN done\./, 'the prompt carries the member\'s record from q2');
        assert.deepEqual(claims, { dm1_x: 'in-progress', dm2_x: 'in-progress' }, 'each claim reached q2\'s file');
        for (const id of ['dm1_x', 'dm2_x']) {
            assert.equal(inOwner(id).status, 'completed', `${id} completed in q2`);
            assert.equal(inOwner(id).notes, 'done in q1\'s lane', `${id}'s notes in q2`);
        }
        assert.equal(inOwner('dep_grp').status, 'completed', 'q2\'s group completes once both members are');
        assert.deepEqual(fileOf(QDIR, QUEST).find((t: Json) => t.id === 'dep_grp'), { id: 'dep_grp', ref: 'q2/dep_grp' }, 'the reference stays id and ref');
        assert.ok(!fileOf(QDIR, QUEST).some((t: Json) => String(t.id).startsWith('dm')), 'no member is written into q1');
        const after = queue().getById(item.id) as QueuedPrompt;
        assert.equal(after.status, 'sent', JSON.stringify({ status: after.status, error: after.error }));
        assert.equal(after.run ?? 'default', 'default', 'run in q1\'s lane');
    });

    test('GRW-2: a member blocked in the owner\'s quest holds the walk', async () => {
        reset();
        script = agentCompletes({});
        const item = await run(todoWalkValue('group', QUEST, 'blk_grp'));
        assert.deepEqual(turns.map(walkedIn).filter(Boolean), ['q2/bm1_x'], 'the first member runs, the blocked one is not sent');
        assert.equal(inOwner('bm1_x').status, 'completed');
        assert.equal(inOwner('bm2_x').status, 'blocked', 'untouched in q2');
        const held = queue().getById(item.id) as QueuedPrompt;
        assert.notEqual(held.status, 'sent', 'the walk holds at the blocked member');
        assert.equal(held.status, 'todo-blocked');
        assert.match(JSON.stringify({ error: held.error, blockedOn: held.blockedOn }), /q2\/gate_x/, 'it names the blocker in q2');
        // The queue editor's member list: the record's members with their quest, their status from q2.
        assert.deepEqual(queue().groupMembers(item.id)?.map((m) => `${m.id}:${m.status}:${m.marker}:${m.title ?? ''}`),
            ['q2/bm1_x:completed:sent:blocked group one', 'q2/bm2_x:blocked:todo:blocked group two']);
    });

    test('GRW-3: acceptPartnerMember queues a group pointer as a walk with work', async () => {
        reset();
        writePartnerPlacements(OWNER, [{ member: 'pm_grp', partner: QUEST, release: 'p@1.0.0', releaseTodo: 'rel', placedAt: '2026-12-30T10:00:00.000Z', state: 'placed' }], QUESTS);
        script = agentCompletes({});
        // The queue's defaults, which an item the tools queue runs with.
        queue().setDefaultTransport('anthropic', 'sdk');
        queue().autoSendEnabled = true;
        // The live ports, but no agent messages or agent groups in this test window.
        const ports = { ...livePartnerMemberPorts(), sendOwnerEvent: () => undefined, notifyUser: () => undefined, partnerGroup: undefined, appendNote: () => undefined };
        const r = await acceptPartnerMember(ports, { partner: QUEST, pointer: 'pm_grp', action: 'queue', run: 'default' });
        assert.equal(r.ok, true, JSON.stringify(r));
        await settleQueue();
        assert.deepEqual(turns.map(walkedIn).filter(Boolean), ['q2/pm1_x', 'q2/pm2_x'], 'the GROUP item over the pointer walks the group\'s members');
        const item = queue().items.find((i) => i.id === (r as { itemId?: string }).itemId) as QueuedPrompt;
        assert.ok(item, 'the queued item');
        assert.equal(item.status, 'sent', JSON.stringify({ status: item.status, error: item.error }));
        assert.equal(item.todoIdPattern, 'pm_grp,q2/pm1_x,q2/pm2_x', 'the todo panel marks the pointer as queued; its members by the ids the walk runs them under');
        assert.equal(inOwner('pm_grp').status, 'completed');
    });

    test('GRW-4: a process loop walks the reference\'s members too', () => {
        const order = liveQueuedProcessPorts().walkOrder('q1/loop_grp');
        assert.ok(order, 'the walk order of the reference');
        assert.deepEqual(order.members.map((m) => `${m.ref}:${m.where}:${m.state}`), ['q2/lm1_x:walked:run', 'q3/third_x:foreign:missing', 'q2/lm2_x:walked:done']);
    });
});
