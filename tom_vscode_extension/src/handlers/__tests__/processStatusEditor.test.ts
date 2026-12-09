/**
 * The Process status editor through the real process store, chat variables and queue under the vscode stub
 * (src/handlers/processStatus-handler.ts, vscimpb202), with the bundled tomspecs on a small spec root.
 *
 *   PSH-1 opened on a TomSpecs run: the page gets the quest, the run, the process and its position, the run's files,
 *         and the spec root found in the quest's repositories (`quest.yaml`); the spec root had no matrix, so it is
 *         written once and the page shows it with its summary
 *   PSH-2 a step ending (the position moves) regenerates the matrix; nothing changing does not
 *   PSH-3 Refresh regenerates it; a run whose process is no TomSpecs process and names no spec-root has no spec section
 *
 * Needs the binary in bin/<platform>/ and tom_som_dart_v0's Meridian document; skipped, saying why, without them.
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261204_vscimpb202_status-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const MERIDIAN = path.resolve(EXT, '..', '..', 'ai_build', 'tom_som_dart_v0', 'documents', 'meridian_order_management.tomspecs.yaml');
function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put(`_ai/quests/${QUEST}/short_description.${QUEST}.md`, '# Quest one (`q1`)\n\nWorks on the Meridian specification.\n');
put(`_ai/quests/${QUEST}/quest.yaml`, 'type: folder\nrepositories:\n  - app\n');
put('_ai/processes/tom_specs/tom_specs.process.yaml', ['id: tom_specs', 'name: TomSpecs', 'phases:', '  - id: phase2', '    name: Phase 2', '    steps:', '      - id: draft', '        name: Draft', '      - id: review', '        name: Review', '    gate:', '      id: g2', ''].join('\n'));
put('_ai/processes/tom_specs/tom_specs.md', '# TomSpecs\n');
put('_ai/processes/other/other.process.yaml', ['id: other', 'name: Other', 'phases:', '  - id: p1', '    steps:', '      - id: s1', '    gate:', '      id: g1', ''].join('\n'));
put('_ai/processes/other/other.md', '# other\n');
put('.tom/tom_vscode_extension.json', '{}\n');
fs.mkdirSync(path.join(WS, 'app', 'specs', 'phase2_solution_blueprint'), { recursive: true });
fs.mkdirSync(path.join(WS, 'app', 'specs', 'documents'), { recursive: true });
if (fs.existsSync(MERIDIAN)) { fs.copyFileSync(MERIDIAN, path.join(WS, 'app', 'specs', 'documents', 'mom.sbp.tomspecs.yaml')); }
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { TrailService } from '../../services/trailService.js';
import { setExtensionPath } from '../handler_shared.js';
import { setDartBinariesExtensionRoot, binaryFileName } from '../../services/dartBinariesStatus.js';
import { getCurrentPlatform } from '../../utils/executableResolver.js';
import { openProcessStatus } from '../processStatus-handler.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const memento = (): unknown => {
    const values = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
};
const subscriptions: Array<{ dispose?: () => unknown }> = [];
const storage = path.join(SANDBOX, 'storage');
fs.mkdirSync(storage, { recursive: true });
const context = {
    subscriptions, extensionPath: EXT, extensionUri: { fsPath: EXT, scheme: 'file' },
    globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
    globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
    asAbsolutePath: (rel: string) => path.join(EXT, rel),
} as never;
setExtensionPath(EXT);
setDartBinariesExtensionRoot(EXT);
TomAiConfiguration.init(context);
TrailService.init(context);
ChatVariablesStore.init(context);
ProcessStateStore.init(context);
TimerEngine.init(context);
PromptQueueManager.init(context);
after(() => {
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const p of panels()) { try { (p as Json).dispose(); } catch { /* gone */ } }
    for (const s of subscriptions.splice(0)) { try { s.dispose?.(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const BINARY = path.join(EXT, 'bin', getCurrentPlatform(), binaryFileName('tomspecs'));
const STATUS = path.join(WS, 'app', 'specs', 'quality', 'status.md');
const panels = (): Json[] => ((vscodeStub.stub.window as Json).__webviewPanels as Json[]).filter((p) => p.viewType === 'tomAi.processStatusEditor');
const models = (): Json[] => panels()[0].webview.__posted.filter((m: Json) => m.type === 'model').map((m: Json) => m.model);
const last = (): Json => models().at(-1);

async function until(what: string, check: () => boolean, ms = 60_000): Promise<void> {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) { throw new Error(`timed out waiting for ${what}`); }
        await new Promise((r) => setTimeout(r, 100));
    }
}

describe('Process status editor (host)', () => {
    test('PSH-1, PSH-2, PSH-3: the page, the matrix written once, regenerated when the step moves and by Refresh', async (t) => {
        if (!fs.existsSync(BINARY) || !fs.existsSync(MERIDIAN)) { t.skip(`needs ${BINARY} and ${MERIDIAN}`); return; }
        const store = await ProcessStateStore.ready;
        assert.equal(store.createRun('r1', 'tom_specs', 'user', true).ok, true);
        openProcessStatus(context);
        // PSH-1: the page, and the first matrix (the spec root had none).
        await until('the first matrix', () => fs.existsSync(STATUS) && !!last()?.spec?.lastRun);
        await until('the page shows it', () => !!last()?.spec?.html);
        const m = last();
        assert.deepEqual([m.quest.id, m.run.name, m.process.id, m.process.name], [QUEST, 'r1', 'tom_specs', 'TomSpecs']);
        assert.match(m.quest.shortDescriptionHtml, /Meridian specification/);
        assert.match(m.position, /Draft/);
        assert.equal(m.stateFile.display, `_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`, 'the todo whose entry holds the position');
        assert.equal(m.process.definition.display, '_ai/processes/tom_specs/tom_specs.process.yaml');
        assert.deepEqual([m.spec.found, m.spec.from, m.spec.specRoot.display], [true, 'repositories', 'app/specs']);
        assert.equal(m.spec.lastRun.ok, true, JSON.stringify(m.spec.lastRun));
        assert.ok(m.spec.summary.length > 0, 'the summary lines');
        assert.match(m.spec.html, /<table>/);
        // PSH-2: nothing changing writes nothing; the step ending writes it again.
        const first = fs.statSync(STATUS).mtimeMs;
        const firstRun = m.spec.lastRun.at;
        await new Promise((r) => setTimeout(r, 1200));
        assert.equal(fs.statSync(STATUS).mtimeMs, first, 'no change: no run');
        assert.equal(store.apply({ step: 'review' }, 'user').ok, true);
        await until('a run after the step moved', () => last()?.spec?.lastRun && last().spec.lastRun.at !== firstRun && !last().spec.refreshing);
        assert.match(last().position, /Review/);
        assert.ok(fs.statSync(STATUS).mtimeMs > first, 'the matrix was written again');
        // PSH-3: Refresh; and a run of another process has no spec section.
        const second = last().spec.lastRun.at;
        panels()[0].webview.__receive({ type: 'refresh' });
        await until('a run after Refresh', () => last()?.spec?.lastRun && last().spec.lastRun.at !== second && !last().spec.refreshing);
        assert.equal(store.createRun('r2', 'other', 'user', true).ok, true);
        await until('the other run', () => last()?.run?.name === 'r2');
        assert.equal(last().spec, null, 'no TomSpecs process, no spec-root: no spec section');
    });
});
