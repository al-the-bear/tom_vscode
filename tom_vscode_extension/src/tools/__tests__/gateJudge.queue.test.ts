/**
 * The judge in the queue (collab_execution 03_cex6): a sandbox workspace with an agent-decided gate and a gate
 * marked for the user, the real queue, process store, quest keeper and judge.
 *
 *   GJQ-1 an agent-decided gate's prompt gets the result-only text; when its run has ended the judge item is queued
 *         into the run before the marker (role, session judge@<run> per prompt based on default@quest-keeper), once;
 *         it waits for the informed session's read-in
 *   GJQ-2 tomAi_decideGate from another item is refused; from the judge it ends the gate's step and takes the choice:
 *         the process moves on, the marker is gone, the decision is in the result document and the Q and A journal
 *   GJQ-3 a judge that fails: the marker moves, the process waits at the decision for the user
 *   GJQ-4 a gate marked for the user: its prompt keeps the buttons, no judge, the marker moves to the decision
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_03_cex6_judge-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put('_ai/processes/gated/gated.process.yaml', [
    'id: gated', 'name: Gated', 'phases:',
    '  - id: p1', '    name: P1', '    steps:', '      - id: work', '        name: Work', '        prompt: Work.',
    '    gate:', '      id: g1', '      name: G1', '      prompt: "Check the work against gates/G1.md.\\n\\n${gate-decision}"',
    '  - id: p2', '    name: P2', '    steps:', '      - id: more', '        name: More', '        prompt: More.',
    '    gate:', '      id: g2', '      name: G2', '      decidedBy: user', '      prompt: "Check again.\\n\\n${gate-decision}"', '',
].join('\n'));
put('_ai/processes/gated/gated.md', '# Gated\n');
put('_ai/roles/quality_assurance/role.md', '# Quality Assurance\n');
put('_ai/roles/quest_keeper/role.md', '# Quest Keeper\n');
put('gates/G1.md', '# G1\n\nAll items pass.\n');
put('.tom/tom_vscode_extension.json', JSON.stringify({ processActionTemplates: { proceed: '${action-prompt}' } }));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { withTiming } from './_timing.js';
import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { confirmProcessAction, gateDecisionOptionLabels, installProcessMoveMarkers } from '../../services/processActionService.js';
import { readSession } from '../../services/agentSdkSessionStore.js';
import { startQuestKeeper } from '../../services/questKeeperLive.js';
import { liveDecideGateDeps, startGateJudge } from '../../services/gateJudgeLive.js';
import { decideGateImpl } from '../../services/gateJudge.js';
import { runAsQueueItem } from '../../services/userWaits.js';
import { ProcessRepository } from '../../utils/processRepository.js';

const HISTORY = path.join(WS, '_ai', 'quests', QUEST, 'history');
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
    ProcessStateStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
    installProcessMoveMarkers();
})();
const keeper = startQuestKeeper(QUEST, HISTORY, WS, () => undefined);
const stopJudge = startGateJudge(HISTORY, () => undefined);
after(() => {
    stopJudge();
    keeper.stop();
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
const store = (): ProcessStateStore => ProcessStateStore.instance!;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const stateOf = (run: string) => new ProcessRepository(path.join(WS, '_ai', 'processes'), path.join(WS, '_ai', 'quests')).readState(QUEST, run);
const ofRun = (run: string): QueuedPrompt[] => queue().items.filter((i) => i.processRun?.run === run);
const markerOf = (run: string): QueuedPrompt | undefined => ofRun(run).find((i) => i.processMove && i.status !== 'sent');
/** The queue finishes `item` as its send would: its status, then the finished hook. */
async function finish(item: QueuedPrompt, outcome: { kind: 'done' } | { kind: 'error'; message: string } = { kind: 'done' }): Promise<void> {
    const live = (queue() as Json)._items.find((i: QueuedPrompt) => i.id === item.id) as QueuedPrompt;
    live.status = outcome.kind === 'done' ? 'sent' : 'error';
    await (queue() as Json)._itemFinished(live, outcome);
    await wait(50);
}
/** A run at the gate step `step` of phase `phase`, its gate prompt queued by Proceed and finished: answers the prompt. */
async function proceedAtGate(run: string, phase: string, step: string): Promise<QueuedPrompt> {
    const made = store().createRun(run, 'gated', 'user', false);
    assert.equal(made.ok, true, JSON.stringify(made));
    queue().setRunQueueSettings(run, { autoSend: false, defaultTransport: 'anthropic' });
    const moved = store().withRun(run, () => store().apply({ phase, step }, 'user'));
    assert.equal((moved as Json).ok, true, JSON.stringify(moved));
    assert.equal((await confirmProcessAction('proceed', undefined, '', undefined, undefined, run)).ok, true);
    const prompt = ofRun(run).find((i) => !i.processMove)!;
    await finish(prompt);
    return prompt;
}

describe('the judge in the queue', () => {
    test('setup', async () => {
        await ProcessStateStore.ready;
        queue().autoSendEnabled = false;
        queue().setDefaultTransport('anthropic');
        for (const r of ['default', 'quest-keeper']) { queue().setRunQueueSettings(r, { autoSend: false, defaultTransport: 'anthropic' }); }
    });

    let judge: QueuedPrompt;
    let gatePrompt: QueuedPrompt;

    test('GJQ-1: the judge item queued before the marker', async () => {
        gatePrompt = await proceedAtGate('r1', 'p1', 'g1');
        assert.match(gatePrompt.originalText, /Gate result[\s\S]*the judge reads your result/, 'the agent\'s text');
        assert.doesNotMatch(gatePrompt.originalText, /gateDecision: true/, 'no buttons');
        const marker = markerOf('r1')!;
        await queue().reachMarker(marker.id);
        const items = ofRun('r1');
        judge = items.find((i) => i.gateJudge)!;
        assert.ok(judge, 'a judge item');
        assert.ok(items.indexOf(judge) < items.indexOf(markerOf('r1')!), 'before the marker');
        assert.equal(markerOf('r1')?.id, marker.id, 'the marker waits');
        assert.deepEqual([judge.run, judge.role, judge.session, judge.gateJudge?.markerId], ['r1', 'quality_assurance', 'judge@r1', marker.id]);
        assert.match(judge.originalText, /Judge the gate[\s\S]*Check the work against gates\/G1\.md[\s\S]*- Gate passed/);
        const session = readSession(HISTORY, 'judge@r1')!;
        assert.deepEqual([session.basedOn, session.mode], ['default@quest-keeper', 'per-prompt']);
        assert.match(queue().sendGateOf(judge) ?? '', /waits for the read-in of default@quest-keeper/, 'it waits like every item based on the informed session');
        await queue().reachMarker(marker.id);
        assert.equal(ofRun('r1').filter((i) => i.gateJudge).length, 1, 'once per marker');
    });

    test('GJQ-2: the decision', async () => {
        const choice = gateDecisionOptionLabels('r1').find((l) => /^Gate passed/.test(l))!;
        assert.ok(choice, gateDecisionOptionLabels('r1').join(' | '));
        const input = { choice, reason: 'Every item of the checklist passes.', resultFile: 'gates/G1.md' };
        const refused = JSON.parse(await runAsQueueItem(gatePrompt.id, () => decideGateImpl(liveDecideGateDeps(), input), 'r1'));
        assert.match(refused.error, /only the decision's deputy/, 'the gate\'s own prompt is no deputy');
        const r = JSON.parse(await withTiming('tomAi_decideGate:typical', () => runAsQueueItem(judge.id, () => decideGateImpl(liveDecideGateDeps(), input), 'r1')));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.appendedTo, 'gates/G1.md');
        assert.deepEqual([stateOf('r1').phase, stateOf('r1').step], ['p2', 'more'], 'passed: on to the next phase');
        assert.equal(markerOf('r1'), undefined, 'the gate\'s step ended: its marker is gone');
        assert.match(fs.readFileSync(path.join(WS, 'gates', 'G1.md'), 'utf8'), /## Decision \(quality_assurance, [\d-]+ [\d:]+\)\n\n\*\*Choice:\*\* Gate passed[\s\S]*\*\*Reason:\*\* Every item of the checklist passes\./);
        const journal = fs.readdirSync(path.join(WS, '_ai', 'quests', QUEST)).filter((f) => f.startsWith('qa.')).map((f) => fs.readFileSync(path.join(WS, '_ai', 'quests', QUEST, f), 'utf8')).join('\n');
        assert.match(journal, /gate judged: Gate passed/);
        await finish(judge);
        assert.deepEqual([stateOf('r1').phase, stateOf('r1').step], ['p2', 'more'], 'the finished judge moves nothing more');
    });

    test('GJQ-3: a judge that fails', async () => {
        await proceedAtGate('r2', 'p1', 'g1');
        const marker = markerOf('r2')!;
        await queue().reachMarker(marker.id);
        const failing = ofRun('r2').find((i) => i.gateJudge)!;
        await finish(failing, { kind: 'error', message: 'the model stopped' });
        assert.equal(queue().items.find((i) => i.id === marker.id)?.status, 'sent', 'the marker moved');
        const r2 = stateOf('r2');
        assert.deepEqual([r2.step, r2.decision], ['g1', true], 'at the gate\'s decision: the user\'s now');
    });

    test('GJQ-4: a gate marked for the user', async () => {
        const prompt = await proceedAtGate('r3', 'p2', 'g2');
        assert.match(prompt.originalText, /gateDecision: true/, 'the buttons');
        const marker = markerOf('r3')!;
        await queue().reachMarker(marker.id);
        assert.equal(ofRun('r3').some((i) => i.gateJudge), false, 'no judge');
        assert.equal(queue().items.find((i) => i.id === marker.id)?.status, 'sent');
        assert.deepEqual([stateOf('r3').step, stateOf('r3').decision], ['g2', true], 'at the decision for the user');
    });
});
