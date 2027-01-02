/**
 * @TOM DEPLOY › DEPLOY AND PUBLISH (handlers/deployPublish-handler.ts, services/deployStatusSource.ts,
 * media/deployPublish/; tom_deploy dpvsx2).
 *
 *   DPV-1 the status source: no deploykit → the fixture, saying where it looked; a deploykit answering a status → it,
 *         read from a real process run (a stand-in deploykit on disk, through runBinaryFile); deploykit's own error
 *         (exit 1) → the error, never the fixture; an answer this view cannot read (a newer format) → an error; a
 *         deploykit without `:status` (its usage, exit 64) → the fixture, saying what it answered; a run that fails
 *         → an error; the arguments
 *   DPV-2 the page state: no quest; the filters kept only while they name something; the fixture's note
 *   DPV-3 the page: the source line (fixture / deploykit), per product its setup and its targets grouped by area with
 *         states, stale, reasons, dependencies and the last run, its environments; the problems; the filters filled and
 *         posting `filter`; Refresh posts `refresh`; an error; no quest; no product yet
 *   DPV-4 the provider: ready reads the status and posts it; a filter is kept per quest and applied; Refresh reads again;
 *         a change under the quest's deploy/ folder reads again (debounced)
 *   DPV-5 the manifest: @TOM DEPLOY with DEPLOY AND PUBLISH, its icon, the show and focus commands, the registration
 *   DPV-6 the actions (tom_deploy dpvsx3): the page shows one button per action the answer lists — on the product, its
 *         two setups and each target — and none other, and posts `action` with where it is listed; progress rows
 *         beside the target whose run todo they run on (a failed one marked); the provider runs a pressed action
 *         through services/deployActions.ts (queued on its run todo; an unlisted one refused, nothing queued), shows
 *         the outcome, and reads the status again when a process item of a run todo ends (not when it only moves);
 *         a page message naming no action is refused; every start makes sure of its hidden lane; `prepare` (Set up a
 *         product) starts the new product's project setup and reads the status again
 *   DPV-7 the plan call: `deploykit :plan --json` with the quest, product, target (none for a product's action),
 *         action, environment and release, read from a real process run; its error; no deploykit: no plan
 *   DPV-9 the Environments and Releases sections (tom_deploy dpvsx4): per environment every deployed unit with its
 *         version, release (or development), when, by whom, its health and drift, nothing deployed said; *Check health*
 *         posts `probe`, which reads the status with `--probe` (a real process run), and the checked answer drops the
 *         "unknown until checked" line; per release its tag, creation, where it was deployed and published, *Open manifest*
 *         only where the answer names one (the provider opens only that file); Create release and Release pipeline in the
 *         Releases section; no release said
 *   DPV-8 the prepare call: `deploykit :setup --prepare --json --quest --product`, its start read from a real process
 *         run; its error, an answer without a start, no JSON, no deploykit; the header's Set up a product button
 */

/* eslint-disable @typescript-eslint/naming-convention -- the chat variables' names (deploy-action, deploy-environment, ...) */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const EXT = path.resolve(__dirname, '..', '..', '..');
const stubbed = installVscodeStub({ workspaceFolders: [EXT] });

import { DeployPublishViewProvider, actionRefFromMessage, deployFiltersKey, filtersFromMessage, type DeployPublishDeps } from '../deployPublish-handler.js';
import {
    deployPlanArgs, deployPrepareArgs, deployProgressRows, deployPublishState, deployStatusArgs, readDeployPlan, readDeployPrepare, readDeployStatus, statusTodos,
    type DeployPublishState, type DeployQueueItem, type DeployStatusRead,
} from '../../services/deployStatusSource.js';
import { runBinaryFile } from '../../services/dartBinariesStatus.js';
import { deployStatusFixture } from '../../utils/deployStatusFixture.js';
import type { ToolLookup } from '../../services/buildTools.js';
import { setExtensionPath } from '../handler_shared.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-publish-')));
after(() => { stubbed.restore(); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

const missing: ToolLookup = { source: 'missing', searched: ['/ws/tom_binaries/tom/darwin-arm64/deploykit (the workspace\'s binaries layer)', 'deploykit on PATH'] };
const found = (p: string): ToolLookup => ({ source: 'layer', path: p, searched: [p] });
const realRunner = (binary: string, args: string[], cwd: string) => runBinaryFile(binary, args, 'deploykit :status', { cwd, timeoutMs: 20_000 });

/** A stand-in deploykit: a script that records its arguments and prints `stdout` with exit code `code`. */
function standIn(name: string, stdout: string, code = 0): string {
    const dir = path.join(SANDBOX, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'answer.txt'), stdout);
    const file = path.join(dir, 'deploykit');
    fs.writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args.txt"\ncat "${dir}/answer.txt"\nexit ${code}\n`);
    fs.chmodSync(file, 0o755);
    return file;
}

describe('DEPLOY AND PUBLISH', () => {
    test('DPV-1: the status source', async (t) => {
        if (process.platform === 'win32') { t.skip('the stand-in deploykit is a shell script'); return; }
        // No deploykit: the fixture, saying where it looked.
        const none = await readDeployStatus({ quest: 'q1', tool: missing, runner: realRunner, cwd: SANDBOX });
        assert.equal(none.source, 'fixture');
        assert.match(none.note!, /deploykit was not found \(looked at: .*binaries layer\).*PATH\)/);
        assert.equal(none.status!.quest, 'q1');
        assert.deepEqual(none.problems, []);
        // A deploykit answering a status: read from a real process run, the quest passed.
        const answer = deployStatusFixture('q1') as Json;
        answer.products[0].title = 'From deploykit';
        const ok = standIn('ok', JSON.stringify(answer));
        const real = await readDeployStatus({ quest: 'q1', tool: found(ok), runner: realRunner, cwd: SANDBOX });
        assert.deepEqual([real.source, real.binary, real.error, real.status?.products[0].title], ['deploykit', ok, undefined, 'From deploykit']);
        assert.deepEqual(fs.readFileSync(path.join(SANDBOX, 'ok', 'args.txt'), 'utf8').trim().split('\n'), deployStatusArgs('q1'));
        assert.deepEqual(deployStatusArgs('q1'), [':status', '--json', '--quest', 'q1']);
        // deploykit's own error: shown as the error, never the fixture.
        const failing = standIn('failing', JSON.stringify({ formatVersion: 1, error: { code: 'unknownQuest', message: 'No quest q1.' } }), 1);
        const failed = await readDeployStatus({ quest: 'q1', tool: found(failing), runner: realRunner, cwd: SANDBOX });
        assert.deepEqual([failed.source, failed.error, failed.status], ['deploykit', 'unknownQuest: No quest q1.', undefined]);
        // An answer this view cannot read: an error.
        const newer = standIn('newer', JSON.stringify({ formatVersion: 7, products: [] }));
        const unreadable = await readDeployStatus({ quest: 'q1', tool: found(newer), runner: realRunner, cwd: SANDBOX });
        assert.equal(unreadable.source, 'deploykit');
        assert.match(unreadable.error!, /cannot read: formatVersion 7 is newer/);
        // A deploykit without :status: the fixture, with what it answered.
        const old = standIn('old', 'Usage: deploykit <command> [options]\nCommands: :processes', 64);
        const usage = await readDeployStatus({ quest: 'q1', tool: found(old), runner: realRunner, cwd: SANDBOX });
        assert.equal(usage.source, 'fixture');
        assert.match(usage.note!, /answered no status \(exit 64: Usage: deploykit <command> \[options\]\)/);
        // A run that fails (no such file): an error.
        const broken = await readDeployStatus({ quest: 'q1', tool: found(path.join(SANDBOX, 'nope', 'deploykit')), runner: realRunner, cwd: SANDBOX });
        assert.equal(broken.source, 'deploykit');
        assert.match(broken.error!, /deploykit :status did not run/);
    });

    test('DPV-2: the page state', () => {
        assert.match(deployPublishState(undefined, undefined, {}).error!, /no quest/);
        const read: DeployStatusRead = { source: 'fixture', status: readFixture('q1'), problems: [], note: 'deploykit was not found' };
        const s = deployPublishState('q1', read, { product: 'advanced_sample', kind: 'gone' });
        assert.deepEqual(s.filters, { product: 'advanced_sample' }, 'a filter naming nothing is dropped');
        assert.deepEqual([s.source, s.note, s.productCount, s.products.length], ['fixture', 'deploykit was not found', 1, 1]);
        assert.deepEqual(s.options.kinds, ['compose-deployment', 'google-play']);
        assert.deepEqual(filtersFromMessage({ product: ' advanced_sample ', environment: '', kind: 3 }), { product: 'advanced_sample' });
        const failed = deployPublishState('q1', { source: 'deploykit', problems: [], error: 'unknownQuest: No quest q1.' }, {});
        assert.deepEqual([failed.error, failed.products, failed.productCount], ['unknownQuest: No quest q1.', [], 0]);
    });

    test('DPV-3: the page', () => {
        const read: DeployStatusRead = { source: 'fixture', status: readFixture('q1'), problems: ['products[0].x: a text'], note: 'deploykit was not found (looked at: PATH)' };
        const { w, posted } = page(deployPublishState('q1', read, {}));
        const doc = w.document;
        assert.equal(doc.getElementById('quest').textContent, 'q1');
        assert.match(doc.getElementById('source').textContent, /^Fixture: model.md’s example answer, not this quest’s products — deploykit was not found/);
        assert.equal(doc.getElementById('problems').hidden, false);
        assert.match(doc.getElementById('problems').textContent, /1 problem in the answer/);
        const product = doc.querySelector('.product[data-product="advanced_sample"]');
        assert.ok(product);
        assert.match(product.querySelector('summary').textContent, /Tom Core advanced sample/);
        const setup = [...product.querySelectorAll('.setup')].map((r: Json) => r.textContent);
        assert.match(setup[0], /Project setup.*done/);
        assert.match(setup[1], /Common setup.*needs rerun/);
        assert.match(product.textContent, /The environment staging has no vault yet\./);
        assert.deepEqual([...product.querySelectorAll('.area')].map((a: Json) => a.dataset.area), ['deployment', 'publishing']);
        const compose = product.querySelector('.target[data-target="compose"]');
        assert.match(compose.textContent, /Docker Compose deployment/);
        assert.equal(compose.querySelector('.state').textContent, 'ready');
        assert.match(compose.textContent, /depends on app-image, web-image, bigbeast/);
        assert.match(compose.textContent, /last: run-release · succeeded · → integration · 1\.4\.0/);
        const play = product.querySelector('.target[data-target="play"]');
        assert.equal(play.querySelector('.state').textContent, 'invalid');
        assert.match(play.querySelector('.reasons').textContent, /is not in the store/);
        assert.match(play.textContent, /never run/);
        assert.match(product.querySelector('.environment').textContent, /integration integration · bigbeast/);
        // The filters: filled from the options; a change posts all three.
        assert.equal(doc.getElementById('filters').hidden, false);
        assert.deepEqual([...doc.getElementById('filterKind').options].map((o: Json) => o.value), ['', 'compose-deployment', 'google-play']);
        assert.deepEqual([...doc.getElementById('filterEnvironment').options].map((o: Json) => o.value), ['', 'dev-mbp', 'integration', 'production']);
        const kind = doc.getElementById('filterKind');
        kind.value = 'google-play';
        kind.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(posted.at(-1), { type: 'filter', product: '', environment: '', kind: 'google-play' });
        doc.querySelector('button[data-action="refresh"]').click();
        assert.deepEqual(posted.at(-1), { type: 'refresh' });
        assert.deepEqual(posted[0], { type: 'ready' });
        w.close();
        // A filtered state: the left-out count.
        const filtered = page(deployPublishState('q1', read, { kind: 'google-play' }));
        assert.equal(filtered.w.document.querySelectorAll('.target').length, 1);
        assert.match(filtered.w.document.querySelector('.hidden-count').textContent, /1 more left out by the filters/);
        assert.equal(filtered.w.document.getElementById('filterKind').value, 'google-play');
        filtered.w.close();
        // deploykit's answer: its source line; an error; no quest; no product.
        const real = page(deployPublishState('q1', { source: 'deploykit', binary: '/bin/deploykit', status: { ...readFixture('q1'), generated: '2027-02-03T14:20:00+01:00' }, problems: [] }, {}));
        assert.equal(real.w.document.getElementById('source').textContent, 'deploykit · 2027-02-03T14:20:00+01:00');
        assert.equal(real.w.document.getElementById('problems').hidden, true);
        real.w.close();
        const failed = page(deployPublishState('q1', { source: 'deploykit', problems: [], error: 'unknownQuest: No quest q1.' }, {}));
        assert.equal(failed.w.document.getElementById('message').textContent, 'unknownQuest: No quest q1.');
        assert.equal(failed.w.document.getElementById('filters').hidden, true);
        failed.w.close();
        const noQuest = page(deployPublishState(undefined, undefined, {}));
        assert.match(noQuest.w.document.getElementById('list').textContent, /This window has no quest/);
        noQuest.w.close();
        const empty = page(deployPublishState('q1', { source: 'deploykit', status: { formatVersion: 1, quest: 'q1', products: [] }, problems: [] }, {}));
        assert.match(empty.w.document.getElementById('list').textContent, /q1 has no product set up for deployment yet/);
        empty.w.close();
    });

    test('DPV-4: the provider', async () => {
        const reads: string[] = [];
        const deployFolder = path.join(SANDBOX, 'quests', 'q1', 'deploy');
        fs.mkdirSync(deployFolder, { recursive: true });
        const deps: DeployPublishDeps = {
            currentQuest: () => 'q1',
            readStatus: async (quest) => { reads.push(quest); return { source: 'fixture', status: readFixture(quest), problems: [], note: 'stand-in' }; },
            deployFolder: () => deployFolder,
            ...quietDeps(),
        };
        const stored = new Map<string, unknown>();
        const memento = { get: (k: string, d?: unknown) => (stored.has(k) ? stored.get(k) : d), update: async (k: string, v: unknown) => { stored.set(k, v); }, keys: () => [...stored.keys()] };
        setExtensionPath(EXT);
        const provider = new DeployPublishViewProvider({ fsPath: EXT, scheme: 'file', path: EXT } as never, memento as never, deps);
        const view = fakeView();
        provider.resolveWebviewView(view.view as never);
        assert.match(view.view.webview.html, /id="filterProduct"/, 'the page through the loader');
        await view.send({ type: 'ready' });
        assert.deepEqual(reads, ['q1']);
        const first = view.states().at(-1)!;
        assert.deepEqual([first.quest, first.source, first.products.length], ['q1', 'fixture', 1]);
        await view.send({ type: 'filter', product: '', environment: 'production', kind: '' });
        assert.deepEqual(stored.get(deployFiltersKey('q1')), { environment: 'production' }, 'kept per quest');
        assert.deepEqual(view.states().at(-1)!.filters, { environment: 'production' });
        assert.equal(reads.length, 1, 'a filter reads nothing again');
        await view.send({ type: 'refresh' });
        assert.equal(reads.length, 2);
        // A change under the quest's deploy/ folder: read again after the debounce.
        const watcher = view.watchers()[0];
        assert.ok(watcher, 'a watcher on the deploy folder');
        watcher.fire();
        await new Promise((r) => setTimeout(r, 700));
        assert.equal(reads.length, 3, 'read again once');
        assert.deepEqual(provider.state().filters, { environment: 'production' });
    });

    test('DPV-6: the actions', async () => {
        const read: DeployStatusRead = { source: 'deploykit', status: readFixture('q1'), problems: [] };
        // The page: one button per listed action, where it is listed; progress beside its target.
        const progress = deployProgressRows([
            { id: 'i1', status: 'sending', run: 'deploy-advanced_sample', process: { id: 'deploy_run_compose-deployment', todo: 'q1/advanced_sample_compose' }, processProgress: { status: 'running', prompts: 2 } },
            { id: 'i2', status: 'error', run: 'deploy-advanced_sample', process: { id: 'deploy_setup_google-play', todo: 'advanced_sample_play' } },
            { id: 'i3', status: 'sent', run: 'deploy-advanced_sample', process: { id: 'deploy_release', todo: 'advanced_sample_setup' } },
            { id: 'i4', status: 'pending', run: 'work', process: { id: 'todo_main', todo: 'other_todo' } },
        ], statusTodos(read.status));
        assert.deepEqual(progress.map((r) => [r.itemId, r.todo, r.status]), [['i1', 'advanced_sample_compose', 'sending'], ['i2', 'advanced_sample_play', 'error']], 'open or failed items of the answer\'s run todos only');
        const { w, posted } = page({ ...deployPublishState('q1', read, {}, progress), message: 'Reconfigure — advanced_sample › play: started (deploy_setup_google-play on advanced_sample_play in deploy-advanced_sample).' });
        const doc = w.document;
        const buttons = (sel: string): string[] => [...doc.querySelectorAll(`${sel} button[data-action="act"]`)].map((b: Json) => b.dataset.id);
        assert.deepEqual(buttons('.actions[data-scope="product"]'), ['create-release', 'release-pipeline']);
        assert.deepEqual(buttons('.actions[data-scope="project"]'), ['setup-project']);
        assert.deepEqual(buttons('.actions[data-scope="common"]'), ['setup-common']);
        assert.deepEqual(buttons('.target[data-target="compose"]'), ['run-development', 'run-release', 'rollback', 'reconfigure', 'open-configuration', 'show-log']);
        assert.deepEqual(buttons('.target[data-target="play"]'), ['reconfigure', 'rotate-credentials'], 'no run button where the answer lists none');
        const all = [...doc.querySelectorAll('button[data-action="act"]')].map((b: Json) => b.dataset.id).sort();
        assert.deepEqual(all, ['create-release', 'open-configuration', 'reconfigure', 'reconfigure', 'release-pipeline', 'rollback', 'rotate-credentials', 'run-development', 'run-release', 'setup-common', 'setup-project', 'show-log'], 'exactly the answer\'s actions');
        assert.match(doc.querySelector('.target[data-target="compose"] .progress').textContent, /⏳ deploy_run_compose-deployment — running · 2 prompts/);
        assert.match(doc.querySelector('.target[data-target="play"] .progress.error').textContent, /✗ deploy_setup_google-play — failed — see the Prompt Queue/);
        assert.match(doc.getElementById('notice').textContent, /started \(deploy_setup_google-play/);
        doc.querySelector('.target[data-target="compose"] button[data-id="run-release"]').click();
        assert.deepEqual(posted.at(-1), { type: 'action', product: 'advanced_sample', scope: 'target', target: 'compose', action: 'run-release' });
        doc.querySelector('.actions[data-scope="product"] button[data-id="create-release"]').click();
        assert.deepEqual(posted.at(-1), { type: 'action', product: 'advanced_sample', scope: 'product', action: 'create-release' });
        doc.querySelector('.actions[data-scope="common"] button[data-id="setup-common"]').click();
        assert.deepEqual(posted.at(-1), { type: 'action', product: 'advanced_sample', scope: 'common', action: 'setup-common' });
        w.close();
        // The message the page posts, read back.
        assert.deepEqual(actionRefFromMessage({ product: 'advanced_sample', scope: 'target', target: 'compose', action: 'rollback' }), { product: 'advanced_sample', scope: 'target', target: 'compose', action: 'rollback' });
        assert.equal(actionRefFromMessage({ product: 'advanced_sample', scope: 'target', action: 'rollback' }), undefined, 'a target action names its target');
        assert.equal(actionRefFromMessage({ product: 'advanced_sample', scope: 'elsewhere', action: 'x' }), undefined);
        // The provider: an action pressed, queued on its run todo; an unlisted one refused; the status read again when an item ends.
        const reads: string[] = [];
        const queued: Json[] = [];
        const lanes: string[] = [];
        let items: DeployQueueItem[] = [];
        let changed: (() => void) | undefined;
        const deps: DeployPublishDeps = {
            currentQuest: () => 'q1',
            readStatus: async (quest) => { reads.push(quest); return read; },
            deployFolder: () => undefined,
            readPlan: async (r) => ({ plan: { product: r.product, target: r.target, action: r.action, allowed: true, reasons: [], steps: [], confirmations: [] } }),
            actions: {
                pick: async (_t, list) => list[0], confirm: async () => true, openFile: async () => undefined,
                ensureLane: async (run) => { lanes.push(run); return { ok: true }; },
                queue: async (item) => { queued.push(item); items = [...items, { id: `n${queued.length}`, status: 'pending', run: item.run, process: { id: item.process, todo: item.todo } }]; return { ok: true, id: `n${queued.length}` }; },
            },
            prepare: { askProduct: async () => 'shop', prepare: async (quest, p) => ({ start: { quest, todo: `${p}_setup`, process: 'deploy_project_setup', run: `deploy-${p}` } }) },
            queueItems: () => items,
            onQueueChange: (listener) => { changed = listener; return { dispose: () => { changed = undefined; } }; },
        };
        setExtensionPath(EXT);
        const provider = new DeployPublishViewProvider({ fsPath: EXT, scheme: 'file', path: EXT } as never, { get: (_k: string, d?: unknown) => d, update: async () => undefined } as never, deps);
        const view = fakeView();
        provider.resolveWebviewView(view.view as never);
        await view.send({ type: 'ready' });
        assert.equal(reads.length, 1);
        await view.send({ type: 'action', product: 'advanced_sample', scope: 'target', target: 'compose', action: 'run-release' });
        assert.deepEqual(queued, [{ quest: 'q1', todo: 'advanced_sample_compose', process: 'deploy_run_compose-deployment', run: 'deploy-advanced_sample', variables: { 'deploy-action': 'run-release', 'deploy-environment': 'integration', 'deploy-release': '1.4.0' } }]);
        const after = view.states().at(-1)!;
        assert.match(after.message!, /Run \(release\) — advanced_sample › compose: started/);
        assert.deepEqual(lanes, ['deploy-advanced_sample'], 'its hidden lane made sure of');
        assert.deepEqual(after.progress.map((r) => [r.itemId, r.status]), [['n1', 'pending']], 'the new item is the target\'s progress');
        await view.send({ type: 'action', product: 'advanced_sample', scope: 'target', target: 'play', action: 'run-release' });
        assert.equal(queued.length, 1, 'an action the answer does not list starts nothing');
        assert.match(view.states().at(-1)!.actionError!, /deploykit does not offer "run-release" for advanced_sample › play/);
        await view.send({ type: 'action', product: 'advanced_sample' });
        assert.match(view.states().at(-1)!.actionError!, /named no action/);
        // Set up a product: prepared, its project setup queued, the status read again.
        await view.send({ type: 'prepare' });
        assert.deepEqual(queued.at(-1), { quest: 'q1', todo: 'shop_setup', process: 'deploy_project_setup', run: 'deploy-shop', variables: { 'deploy-action': 'setup-project' } });
        assert.deepEqual(lanes.at(-1), 'deploy-shop');
        assert.match(view.states().at(-1)!.message!, /Set up a product — shop: started/);
        assert.equal(reads.length, 2, 'the status is read again after a product is set up');
        items = items.filter((i) => i.run !== 'deploy-shop');
        // The item moves (pending → sending): posted again, not read again; it ends (sent): read again.
        items = items.map((i) => ({ ...i, status: 'sending' }));
        changed!();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(reads.length, 2, 'a move reads nothing again');
        assert.equal(view.states().at(-1)!.progress[0].status, 'sending');
        items = items.map((i) => ({ ...i, status: 'sent' }));
        changed!();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(reads.length, 3, 'an item that ended reads the status again');
        assert.deepEqual(view.states().at(-1)!.progress, []);
    });

    test('DPV-7: the plan call', async (t) => {
        if (process.platform === 'win32') { t.skip('the stand-in deploykit is a shell script'); return; }
        const request = { quest: 'q1', product: 'advanced_sample', target: 'compose', action: 'run-release', environment: 'integration', release: '1.4.0' };
        assert.deepEqual(deployPlanArgs(request), [':plan', '--json', '--quest', 'q1', '--product', 'advanced_sample', '--target', 'compose', '--action', 'run-release', '--environment', 'integration', '--release', '1.4.0']);
        assert.deepEqual(deployPlanArgs({ quest: 'q1', product: 'advanced_sample', target: '', action: 'release-pipeline' }), [':plan', '--json', '--quest', 'q1', '--product', 'advanced_sample', '--action', 'release-pipeline'], 'a product\'s action names no target');
        const plan = { formatVersion: 1, product: 'advanced_sample', target: 'compose', action: 'run-release', environment: 'integration', release: '1.4.0', allowed: true, reasons: [], steps: [{ target: 'compose', action: 'run-release', why: 'requested', detail: 'backup' }], confirmations: [] };
        const ok = standIn('plan-ok', JSON.stringify(plan));
        const read = await readDeployPlan({ request, tool: found(ok), runner: realRunner, cwd: SANDBOX });
        assert.deepEqual([read.error, read.plan?.allowed, read.plan?.steps[0].detail], [undefined, true, 'backup']);
        assert.deepEqual(fs.readFileSync(path.join(SANDBOX, 'plan-ok', 'args.txt'), 'utf8').trim().split('\n'), deployPlanArgs(request));
        const failing = standIn('plan-failing', JSON.stringify({ formatVersion: 1, error: { code: 'unknownTarget', message: 'No target compose.' } }), 1);
        assert.equal((await readDeployPlan({ request, tool: found(failing), runner: realRunner, cwd: SANDBOX })).error, 'unknownTarget: No target compose.');
        const old = standIn('plan-old', 'Usage: deploykit <command>', 64);
        assert.match((await readDeployPlan({ request, tool: found(old), runner: realRunner, cwd: SANDBOX })).error!, /answered no plan \(exit 64: Usage: deploykit <command>\)/);
        assert.match((await readDeployPlan({ request, tool: missing, runner: realRunner, cwd: SANDBOX })).error!, /deploykit was not found: the plan of this action cannot be shown, so it is not started/);
    });

    test('DPV-9: environments and releases', async (t) => {
        const status = readFixture('q1');
        const p0 = status.products[0];
        p0.environments = [
            { environment: 'integration', profile: 'integration', target: 'bigbeast', units: [
                { unit: 'app', version: '1.4.0', release: '1.4.0', at: '2027-02-03T14:12:40+01:00', by: 'agent_software_engineer', health: 'unknown', drift: [] },
                { unit: 'auth', version: '1.4.0-dev', at: '2027-02-02T09:00:00+01:00', by: 'user', health: 'unknown', drift: ['jwt_signing_key'] },
            ] },
            { environment: 'production', profile: 'production', target: 'bigbeast', units: [] },
        ];
        p0.releases = [
            { version: '1.4.0', created: '2027-02-03T13:58:10+01:00', tag: 'advanced_sample-v1.4.0', manifest: '_ai/quests/q1/deploy/advanced_sample/state/releases/1.4.0.yaml', deployedTo: ['integration'], publishedTo: ['play-internal'] },
            { version: '1.3.2', tag: 'advanced_sample-v1.3.2', deployedTo: [], publishedTo: [] },
        ];
        const read: DeployStatusRead = { source: 'deploykit', status, problems: [] };
        const { w, posted } = page(deployPublishState('q1', read, {}));
        const doc = w.document;
        const integration = doc.querySelector('.environment[data-environment="integration"]');
        assert.match(integration.textContent, /integration integration · bigbeast/);
        const app = integration.querySelector('.unit[data-unit="app"]');
        assert.equal(app.querySelector('.state').textContent, 'unknown');
        assert.match(app.textContent, /1\.4\.0 · release 1\.4\.0 · 2027-02-03T14:12:40\+01:00 · by agent_software_engineer/);
        const auth = integration.querySelector('.unit[data-unit="auth"]');
        assert.match(auth.textContent, /1\.4\.0-dev · development · 2027-02-02T09:00:00\+01:00 · by user/);
        assert.match(auth.querySelector('.drift').textContent, /drift: jwt_signing_key/);
        assert.match(doc.querySelector('.environment[data-environment="production"]').textContent, /Nothing deployed\./);
        assert.match(doc.querySelector('.health-note').textContent, /Health is unknown until checked/);
        doc.querySelector('button[data-action="probe"]').click();
        assert.deepEqual(posted.at(-1), { type: 'probe' });
        const r140 = doc.querySelector('.release[data-release="1.4.0"]');
        assert.match(r140.textContent, /advanced_sample-v1\.4\.0 · 2027-02-03T13:58:10\+01:00/);
        assert.match(r140.textContent, /deployed to integration · published to play-internal/);
        r140.querySelector('button[data-action="openManifest"]').click();
        assert.deepEqual(posted.at(-1), { type: 'openManifest', product: 'advanced_sample', version: '1.4.0' });
        const r132 = doc.querySelector('.release[data-release="1.3.2"]');
        assert.match(r132.textContent, /not deployed or published yet/);
        assert.equal(r132.querySelector('button[data-action="openManifest"]'), null, 'no manifest named: no button');
        // Create release and Release pipeline stand in the Releases section, after the releases.
        const releasesTitle = [...doc.querySelectorAll('.section-title')].find((e: Json) => e.textContent === 'Releases') as Json;
        assert.ok(releasesTitle);
        const productActions = doc.querySelector('.actions[data-scope="product"]');
        assert.ok(releasesTitle.compareDocumentPosition(productActions) & w.Node.DOCUMENT_POSITION_FOLLOWING, 'the product actions follow the Releases title');
        assert.ok(r132.compareDocumentPosition(productActions) & w.Node.DOCUMENT_POSITION_FOLLOWING);
        w.close();
        // Checked health: the health shown, no "unknown" line; no release: said.
        p0.environments[0].units[0].health = 'healthy';
        p0.environments[0].units[1].health = 'unhealthy';
        const checked = page(deployPublishState('q1', { ...read, probed: true }, {}));
        assert.equal(checked.w.document.querySelector('.health-note'), null);
        assert.deepEqual([...checked.w.document.querySelectorAll('.unit .state')].map((e: Json) => e.textContent), ['healthy', 'unhealthy']);
        checked.w.close();
        const none = page(deployPublishState('q1', { source: 'deploykit', status: { ...readFixture('q1'), products: [{ ...readFixture('q1').products[0], releases: [], environments: [] }] }, problems: [] }, {}));
        assert.match(none.w.document.getElementById('list').textContent, /No release yet\./);
        assert.match(none.w.document.getElementById('list').textContent, /No environment\./);
        none.w.close();
        // The probe: `--probe` on the status call, from a real process run; the read says it was probed.
        if (process.platform === 'win32') { t.skip('the stand-in deploykit is a shell script'); return; }
        assert.deepEqual(deployStatusArgs('q1', { probe: true }), [':status', '--json', '--quest', 'q1', '--probe']);
        const probed = standIn('probe', JSON.stringify(deployStatusFixture('q1')));
        const probeRead = await readDeployStatus({ quest: 'q1', tool: found(probed), runner: realRunner, cwd: SANDBOX, probe: true });
        assert.deepEqual(fs.readFileSync(path.join(SANDBOX, 'probe', 'args.txt'), 'utf8').trim().split('\n'), deployStatusArgs('q1', { probe: true }));
        assert.deepEqual([probeRead.probed, deployPublishState('q1', probeRead, {}).healthChecked], [true, true]);
        assert.equal((await readDeployStatus({ quest: 'q1', tool: found(probed), runner: realRunner, cwd: SANDBOX })).probed, undefined);
        // The provider: probe reads with --probe; Open manifest opens only the manifest the answer names.
        const reads: Json[] = [];
        const opened: string[] = [];
        const deps: DeployPublishDeps = {
            currentQuest: () => 'q1',
            readStatus: async (quest, opts) => { reads.push(opts ?? {}); return { ...read, ...(opts?.probe ? { probed: true } : {}) }; },
            deployFolder: () => undefined,
            ...quietDeps(),
        };
        deps.actions = { ...deps.actions, openFile: async (file) => { opened.push(file); } };
        setExtensionPath(EXT);
        const provider = new DeployPublishViewProvider({ fsPath: EXT, scheme: 'file', path: EXT } as never, { get: (_k: string, d?: unknown) => d, update: async () => undefined } as never, deps);
        const view = fakeView();
        provider.resolveWebviewView(view.view as never);
        await view.send({ type: 'ready' });
        await view.send({ type: 'probe' });
        assert.deepEqual(reads, [{}, { probe: true }]);
        assert.equal(view.states().at(-1)!.healthChecked, true);
        await view.send({ type: 'refresh' });
        assert.equal(view.states().at(-1)!.healthChecked, undefined, 'a plain read shows health unchecked again');
        await view.send({ type: 'openManifest', product: 'advanced_sample', version: '1.4.0' });
        assert.deepEqual(opened, ['_ai/quests/q1/deploy/advanced_sample/state/releases/1.4.0.yaml']);
        await view.send({ type: 'openManifest', product: 'advanced_sample', version: '1.3.2' });
        assert.equal(opened.length, 1, 'no manifest named: nothing opened');
        assert.match(view.states().at(-1)!.actionError!, /deploykit names no manifest for advanced_sample 1\.3\.2/);
        await view.send({ type: 'openManifest', product: 'advanced_sample' });
        assert.match(view.states().at(-1)!.actionError!, /named no release/);
    });

    test('DPV-8: the prepare call', async (t) => {
        if (process.platform === 'win32') { t.skip('the stand-in deploykit is a shell script'); return; }
        assert.deepEqual(deployPrepareArgs('q1', 'shop'), [':setup', '--prepare', '--json', '--quest', 'q1', '--product', 'shop']);
        const start = { quest: 'q1', todo: 'shop_setup', process: 'deploy_project_setup', run: 'deploy-shop' };
        const ok = standIn('prepare-ok', JSON.stringify({ formatVersion: 1, start, lane: { run: 'deploy-shop', hidden: true }, filed: ['shop_deploy', 'shop_setup'] }));
        assert.deepEqual(await readDeployPrepare({ quest: 'q1', product: 'shop', tool: found(ok), runner: realRunner, cwd: SANDBOX }), { start });
        assert.deepEqual(fs.readFileSync(path.join(SANDBOX, 'prepare-ok', 'args.txt'), 'utf8').trim().split('\n'), deployPrepareArgs('q1', 'shop'));
        const failing = standIn('prepare-failing', JSON.stringify({ formatVersion: 1, error: { code: 'productExists', message: 'shop is set up already.' } }), 1);
        assert.equal((await readDeployPrepare({ quest: 'q1', product: 'shop', tool: found(failing), runner: realRunner, cwd: SANDBOX })).error, 'productExists: shop is set up already.');
        const noStart = standIn('prepare-nostart', JSON.stringify({ formatVersion: 1, filed: [] }));
        assert.match((await readDeployPrepare({ quest: 'q1', product: 'shop', tool: found(noStart), runner: realRunner, cwd: SANDBOX })).error!, /answered no start/);
        const old = standIn('prepare-old', 'Usage: deploykit <command>', 64);
        assert.match((await readDeployPrepare({ quest: 'q1', product: 'shop', tool: found(old), runner: realRunner, cwd: SANDBOX })).error!, /answered no JSON \(exit 64: Usage: deploykit <command>\)/);
        assert.equal((await readDeployPrepare({ quest: 'q1', product: 'shop', tool: missing, runner: realRunner, cwd: SANDBOX })).error, 'deploykit was not found');
        const html = fs.readFileSync(path.join(EXT, 'media', 'deployPublish', 'index.html'), 'utf8');
        assert.match(html, /<button data-action="prepare"[^>]*>.*Set up a product…<\/button>/);
    });

    test('DPV-5: the manifest', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        const container = pkg.contributes.viewsContainers.activitybar.find((c: Json) => c.id === 'tomAi-deploy-sidebar');
        assert.deepEqual([container?.title, container?.icon], ['@TOM DEPLOY', 'resources/tom-deploy-sidebar.svg']);
        assert.ok(fs.existsSync(path.join(EXT, 'resources', 'tom-deploy-sidebar.svg')));
        assert.deepEqual(pkg.contributes.views['tomAi-deploy-sidebar'].map((v: Json) => [v.id, v.name, v.type]), [['tomAi.deployPublish', 'DEPLOY AND PUBLISH', 'webview']]);
        const title = (id: string): string | undefined => pkg.contributes.commands.find((c: Json) => c.command === id)?.title;
        assert.equal(title('tomAi.showDeployPublish'), '@T: Deploy and Publish');
        assert.match(title('tomAi.tomDeploySidebar.focus') ?? '', /Focus @TOM DEPLOY/);
        const ext = fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8');
        assert.match(ext, /registerDeployPublishView\(context\)/);
        assert.match(ext, /'tomAi\.tomDeploySidebar\.focus',\s*async \(\) => \{\s*await vscode\.commands\.executeCommand\('workbench\.view\.extension\.tomAi-deploy-sidebar'\)/);
    });
});

/** The action, plan and queue members of the deps, doing nothing (a view that is only looked at). */
function quietDeps(): Pick<DeployPublishDeps, 'readPlan' | 'actions' | 'prepare' | 'queueItems' | 'onQueueChange'> {
    return {
        readPlan: async () => ({ error: 'no plan in this test' }),
        actions: { pick: async () => undefined, confirm: async () => false, openFile: async () => undefined, ensureLane: async () => ({ ok: false, error: 'no lanes in this test' }), queue: async () => ({ ok: false, error: 'no queue in this test' }) },
        prepare: { askProduct: async () => undefined, prepare: async () => ({ error: 'no deploykit in this test' }) },
        queueItems: () => [],
        onQueueChange: () => ({ dispose: () => undefined }),
    };
}

function readFixture(quest: string): NonNullable<DeployStatusRead['status']> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { parseDeployStatus } = require('../../utils/deployStatus.js') as typeof import('../../utils/deployStatus');
    return parseDeployStatus(deployStatusFixture(quest)).status!;
}

/** The page in a JSDOM with the host stubbed, showing `state`. */
function page(state: DeployPublishState): { w: Json; posted: Json[] } {
    const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'deployPublish', f), 'utf8');
    const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
    const posted: Json[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = {};
    w.eval(read('main.js'));
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state: JSON.parse(JSON.stringify(state)) } }));
    return { w, posted };
}

/** A webview view that records what is posted and lets the test send the page's messages; its watchers can fire. */
function fakeView(): { view: Json; send(m: Json): Promise<void>; states(): DeployPublishState[]; watchers(): Array<{ fire(): void }> } {
    const posted: Json[] = [];
    let onMessage: ((m: Json) => unknown) | undefined;
    const view = {
        visible: true,
        webview: {
            options: {}, html: '',
            asWebviewUri: (u: Json) => u,
            cspSource: 'vscode-resource:',
            onDidReceiveMessage: (cb: (m: Json) => unknown) => { onMessage = cb; return { dispose: () => undefined }; },
            postMessage: async (m: Json) => { posted.push(JSON.parse(JSON.stringify(m))); return true; },
        },
        onDidChangeVisibility: () => ({ dispose: () => undefined }),
        onDidDispose: () => ({ dispose: () => undefined }),
    };
    const fired: Array<{ fire(): void }> = [];
    const vs = stubbed.stub as Json;
    const original = vs.workspace.createFileSystemWatcher;
    vs.workspace.createFileSystemWatcher = () => {
        const listeners: Array<() => void> = [];
        const w = { onDidCreate: (cb: () => void) => { listeners.push(cb); }, onDidChange: (cb: () => void) => { listeners.push(cb); }, onDidDelete: (cb: () => void) => { listeners.push(cb); }, dispose: () => undefined };
        fired.push({ fire: () => { listeners[1]?.(); } });
        return w;
    };
    after(() => { vs.workspace.createFileSystemWatcher = original; });
    return {
        view,
        send: async (m) => { await onMessage?.(m); await new Promise((r) => setTimeout(r, 10)); },
        states: () => posted.filter((m) => m.type === 'state').map((m) => m.state),
        watchers: () => fired,
    };
}
