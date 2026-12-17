/**
 * RELEASE EXPLORER's pages (handlers/releaseExplorer-handler.ts, release_cycles 10_rcy4) with their ports stubbed.
 *
 *   REH-1 one panel per release: opening it again brings it forward; a closed one is opened anew; the watcher's
 *         refresh posts every open page again
 *   REH-2 each writing button calls its tool with the release's arguments (as the user's own action), its answer shown
 *   REH-3 a release of another quest: the button offers that quest's window and calls no tool
 *   REH-4 the header's buttons, Proceed anyway, a release that is gone
 *   REH-5 the release todo's actions (collab_execution 10_cex4): Queue calls tomAi_queueReleaseTodo and shows its
 *         checks' refusal; Pause, Resume and Abort call tomAi_releaseTodoAction (Abort only when confirmed); Edit and
 *         Replan open the RELEASE TODOS editor; Open release run opens the release's lane
 *   REH-6 Needs attention's actions (10_cex6): Retry and Cancel group call tomAi_releaseTodoAction with the item,
 *         Proceed anyway (leases) the queue's, Answer opens the ask, RESOURCE LEASES is focused
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { ReleaseExplorerPages, toolCallOf, type ExplorerDeps, type ExplorerMessage, type ExplorerPanel } from '../releaseExplorer-handler.js';
import { input } from '../../utils/__tests__/_releaseViewStub.js';

interface FakePanel extends ExplorerPanel { posted: Array<Record<string, unknown>>; send(m: ExplorerMessage): Promise<void>; revealed: number; close(): void }

function world(windowQuest = 'q', o: { confirm?: boolean; refuseQueue?: boolean } = {}) {
    const panels: FakePanel[] = [];
    const calls: string[] = [];
    let handler: ((m: ExplorerMessage) => void) | undefined;
    const deps: ExplorerDeps = {
        input: (ref, quest) => (ref === 'app@9.9.9' ? { error: `There is no release ${ref} in quest ${quest}.` } : input()),
        windowQuest: () => windowQuest,
        createPanel: (title) => {
            let disposeFn: () => void = () => undefined;
            let onMsg: (m: ExplorerMessage) => void = () => undefined;
            const p: FakePanel = {
                posted: [], revealed: 0,
                reveal: () => { p.revealed++; },
                dispose: () => disposeFn(),
                close: () => disposeFn(),
                webview: { postMessage: async (m) => { p.posted.push(m as Record<string, unknown>); return true; }, onDidReceiveMessage: (fn) => { onMsg = fn; handler = fn; } },
                onDidDispose: (fn) => { disposeFn = fn; },
                send: async (m) => { onMsg(m); await new Promise((r) => setImmediate(r)); },
            };
            calls.push(`panel ${title}`);
            panels.push(p);
            return p;
        },
        runTool: async (name, args) => {
            calls.push(`${name} ${JSON.stringify(args)}`);
            if (o.refuseQueue && name === 'tomAi_queueReleaseTodo') {
                return JSON.stringify({ ok: false, code: 'planRefused', error: 'The release todo rel1 does not pass its checks: g1 is in two release phase todos.', findings: [{ code: 'groupTwice' }] });
            }
            return JSON.stringify({ ok: true, outcome: 'clean' });
        },
        offerWindow: async (quest, why) => { calls.push(`window ${quest}: ${why}`); return false; },
        openRun: async (r) => { calls.push(`run ${r.ref}`); },
        openPrm: async (r) => { calls.push(`prm ${r.ref}`); },
        openFolder: async (f) => { calls.push(`folder ${f}`); },
        openReport: async (f) => { calls.push(`report ${f}`); },
        openTodos: async (ref, quest) => { calls.push(`todos ${ref} ${quest}`); },
        proceedAnyway: (id) => { calls.push(`proceed ${id}`); return id === 'item7'; },
        openReleaseRun: async (lane) => { calls.push(`lane ${lane}`); },
        confirm: async (text, action) => { calls.push(`confirm ${action}: ${text.split('?')[0]}`); return o.confirm ?? true; },
        proceedAnywayLeases: (id) => { calls.push(`leases ${id}`); return id === 'gi8'; },
        openAsk: async (id) => { calls.push(`ask ${id}`); },
        openLeases: async () => { calls.push('leases view'); },
    };
    void handler;
    return { pages: new ReleaseExplorerPages(deps), panels, calls };
}

describe('RELEASE EXPLORER pages (10_rcy4)', () => {
    test('REH-1: one panel per release', async () => {
        const { pages, panels, calls } = world();
        pages.open('app@1.5.0', 'q');
        pages.open('app@1.5.0', 'q');
        pages.open('app@1.4.0', 'q');
        assert.deepEqual(calls, ['panel Release app@1.5.0', 'panel Release app@1.4.0']);
        assert.equal(panels[0].revealed, 1);
        assert.equal(pages.count, 2);
        await panels[0].send({ type: 'ready' });
        assert.equal(panels[0].posted.at(-1)?.type, 'page');
        panels[0].close();
        assert.equal(pages.count, 1);
        pages.open('app@1.5.0', 'q');
        assert.equal(panels.length, 3, 'a closed page is opened anew');
        const before = panels[1].posted.length;
        pages.refreshAll();
        await new Promise((r) => setImmediate(r)); // the input may be read asynchronously (10_cex6)
        assert.equal(panels[1].posted.length, before + 1);
    });

    test('REH-2: the buttons call their tools with the release\'s arguments', async () => {
        const { pages, panels, calls } = world();
        pages.open('app@1.5.0', 'q');
        const p = panels[0];
        await p.send({ type: 'ready' });
        for (const m of [{ type: 'sync' }, { type: 'checkSync', point: 'SYNPOI-SYNC-1' }, { type: 'redGreen', item: 'CHI-ITEM-2' }, { type: 'takeIn', from: 'app@1.3.1' }, { type: 'replay', from: 'app@1.3.1' }, { type: 'trace', item: 'CHI-ITEM-1' }]) {
            await p.send(m);
        }
        assert.deepEqual(calls.slice(1), [
            'tomAi_syncDependencies {"release":"app@1.5.0"}',
            'tomAi_checkSyncPoints {"release":"app@1.5.0","point":"SYNPOI-SYNC-1"}',
            'tomAi_defectRedGreen {"release":"app@1.5.0","item":"CHI-ITEM-2"}',
            'tomAi_takeIn {"release":"app@1.5.0","from":"app@1.3.1"}',
            'tomAi_replay {"items":"app@1.3.1","onto":"app@1.5.0","owe":true}',
            'tomAi_specTrace {"release":"app@1.5.0","item":"CHI-ITEM-1"}',
        ]);
        assert.ok(p.posted.some((m) => m.type === 'answer' && m.action === 'Sync dependencies' && m.ok === true));
        assert.ok(p.posted.some((m) => m.type === 'trace' && m.item === 'CHI-ITEM-1'));
        assert.equal(toolCallOf('app@1.5.0', { type: 'unknown' }), undefined);
    });

    test('REH-3: another quest\'s release offers its window', async () => {
        const { pages, panels, calls } = world('other');
        pages.open('app@1.5.0', 'q');
        await panels[0].send({ type: 'ready' });
        await panels[0].send({ type: 'sync' });
        assert.deepEqual(calls.slice(1), ['window q: Sync dependencies of app@1.5.0']);
    });

    test('REH-4: header buttons, Proceed anyway, a gone release', async () => {
        const { pages, panels, calls } = world();
        pages.open('app@1.5.0', 'q');
        const p = panels[0];
        await p.send({ type: 'ready' });
        for (const m of [{ type: 'openRun' }, { type: 'openPrm' }, { type: 'openFolder' }, { type: 'openReport', file: '/r/x.md' }, { type: 'openTodos' }, { type: 'proceedAnyway', id: 'item7' }, { type: 'proceedAnyway', id: 'gone' }]) { await p.send(m); }
        assert.deepEqual(calls.slice(1), ['run app@1.5.0', 'prm app@1.5.0', 'folder /r/products/app/releases/1.5.0', 'report /r/x.md', 'todos app@1.5.0 q', 'proceed item7', 'proceed gone']);
        assert.ok(p.posted.some((m) => m.type === 'answer' && m.action === 'Proceed anyway' && m.ok === false));
        pages.open('app@9.9.9', 'q');
        await panels[1].send({ type: 'ready' });
        assert.deepEqual(panels[1].posted.at(-1), { type: 'empty', text: 'There is no release app@9.9.9 in quest q.' });
    });

    test('REH-5: the release todo\'s actions', async () => {
        const { pages, panels, calls } = world();
        pages.open('app@1.5.0', 'q');
        const p = panels[0];
        await p.send({ type: 'ready' });
        for (const m of [{ type: 'queuePhase', id: 'ph3' }, { type: 'pause' }, { type: 'resume' }, { type: 'abort' }, { type: 'editTodos' }, { type: 'replan' }, { type: 'openReleaseRun' }]) { await p.send(m); }
        assert.deepEqual(calls.slice(1), [
            'tomAi_queueReleaseTodo {"releasePhaseTodo":"ph3"}',
            'tomAi_releaseTodoAction {"action":"pause","release":"app@1.5.0"}',
            'tomAi_releaseTodoAction {"action":"resume","release":"app@1.5.0"}',
            'confirm Abort: Abort the release todo rel1 of app@1.5.0',
            'tomAi_releaseTodoAction {"action":"abort","release":"app@1.5.0"}',
            'todos app@1.5.0 q', 'todos app@1.5.0 q', 'lane rel-app-1_5_0',
        ]);
        // The queuing checks refuse an inconsistent plan: the refusal is shown, nothing else runs.
        const refused = world('q', { refuseQueue: true, confirm: false });
        refused.pages.open('app@1.5.0', 'q');
        const r = refused.panels[0];
        await r.send({ type: 'ready' });
        await r.send({ type: 'queuePhase', id: 'ph3' });
        await r.send({ type: 'abort' });
        assert.deepEqual(r.posted.filter((m) => m.type === 'answer').map((m) => [m.action, m.ok, m.text]), [['Queue ph3', false, 'The release todo rel1 does not pass its checks: g1 is in two release phase todos.']]);
        assert.ok(!refused.calls.some((c) => c.startsWith('tomAi_releaseTodoAction')), 'Abort declined: no tool call');
    });

    test('REH-6: Needs attention\'s actions', async () => {
        const { pages, panels, calls } = world();
        pages.open('app@1.5.0', 'q');
        const p = panels[0];
        await p.send({ type: 'ready' });
        for (const m of [{ type: 'retryItem', id: 'gi7' }, { type: 'cancelGroup', id: 'gi7' }, { type: 'proceedLeases', id: 'gi8' }, { type: 'proceedLeases', id: 'gone' }, { type: 'openAsk', id: 'ask1' }, { type: 'openLeases' }]) { await p.send(m); }
        assert.deepEqual(calls.slice(1), [
            'tomAi_releaseTodoAction {"action":"retry","item":"gi7"}',
            'tomAi_releaseTodoAction {"action":"cancel-group","item":"gi7"}',
            'leases gi8', 'leases gone', 'ask ask1', 'leases view',
        ]);
        assert.ok(p.posted.some((m) => m.type === 'answer' && m.action === 'Proceed anyway' && m.ok === false && m.text === 'the item no longer waits for leases'));
    });
});
