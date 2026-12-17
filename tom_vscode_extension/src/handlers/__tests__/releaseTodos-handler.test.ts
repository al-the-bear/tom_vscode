/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * RELEASE TODOS' pages (handlers/releaseTodos-handler.ts, release_cycles 10_rcy5) with their ports stubbed.
 *
 *   RTH-1 one panel per release; opening it selects the release; the watcher's refresh posts every page again
 *   RTH-2 each edit calls its tools in order with the tree model's arguments: add (picked), move, reorder, remove,
 *         remove several (asks you; declined writes nothing), remove a release phase todo, add a release phase todo,
 *         set the work type (picked)
 *   RTH-3 a refused edit (the model's rule, a tool's refusal) reads the tree again and shows the reason on its node
 *   RTH-4 the todo panel's release todo row: `{questId, todoId}` names the release; a todo that is no release todo
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { ReleaseTodosPages, releaseTargetOf, type TodosDeps, type TodosMessage, type TodosPanel } from '../releaseTodos-handler.js';
import { fixtureTree, releaseTodosFixture } from '../../utils/__tests__/_releaseTodosFixture.js';

interface FakePanel extends TodosPanel { posted: Array<Record<string, unknown>>; send(m: TodosMessage): Promise<void> }

function world(o: { refuseTool?: string; confirm?: boolean } = {}) {
    const calls: string[] = [];
    const panels: FakePanel[] = [];
    const deps: TodosDeps = {
        input: () => { const { tree, resolver } = fixtureTree(); return { header: { release: 'app@1.5.0', light: 'idle', lightLabel: 'idle' }, tree, resolver, release: { ref: 'app@1.5.0', quest: 'q', releaseTodo: { id: 'rel', title: 't', status: 'group' } } }; },
        createPanel: (title) => {
            let onMsg: (m: TodosMessage) => void = () => undefined;
            const p: FakePanel = {
                posted: [], reveal: () => { calls.push('reveal'); },
                webview: { postMessage: async (m) => { p.posted.push(m as Record<string, unknown>); return true; }, onDidReceiveMessage: (fn) => { onMsg = fn; } },
                onDidDispose: () => undefined,
                send: async (m) => { onMsg(m); await new Promise((r) => setImmediate(r)); },
            };
            calls.push(`panel ${title}`);
            panels.push(p);
            return p;
        },
        selectRelease: (ref, quest) => { calls.push(`select ${ref} ${quest}`); },
        runTool: async (name, input) => {
            calls.push(`${name} ${JSON.stringify(input)}`);
            return JSON.stringify(o.refuseTool && name === o.refuseTool ? { ok: false, code: 'recordChanged', error: 'the file changed since it was read' } : { ok: true });
        },
        confirm: async (t) => { calls.push(`confirm ${t.split('?')[0]}`); return o.confirm ?? true; },
        pickMember: async (_tree, parent) => ({ kind: 'addMember', parent: parent.key, member: 'q/t5' }),
        pickWorkType: async () => 'tom_dev',
        openProcess: async () => { calls.push('process'); },
        openTodo: async (q, id) => { calls.push(`open ${q}/${id}`); },
        showTodo: async (q, id) => { calls.push(`show ${q}/${id}`); },
    };
    return { pages: new ReleaseTodosPages(deps), panels, calls };
}

const tools = (calls: string[]): string[] => calls.filter((c) => c.startsWith('tomAi_'));

describe('RELEASE TODOS pages (10_rcy5)', () => {
    test('RTH-1: one panel per release, the release selected', async () => {
        const { pages, panels, calls } = world();
        pages.open('app@1.5.0', 'q');
        pages.open('app@1.5.0', 'q');
        assert.deepEqual(calls, ['select app@1.5.0 q', 'panel Release Todos app@1.5.0', 'select app@1.5.0 q', 'reveal']);
        assert.equal(pages.count, 1);
        await panels[0].send({ type: 'ready' });
        assert.equal(panels[0].posted.at(-1)?.type, 'tree');
        const n = panels[0].posted.length;
        pages.refreshAll();
        assert.equal(panels[0].posted.length, n + 1);
    });

    test('RTH-2: each edit calls its tools', async () => {
        const { pages, panels, calls } = world();
        pages.open('app@1.5.0', 'q');
        const p = panels[0];
        await p.send({ type: 'ready' });
        for (const m of [
            { type: 'addMember', parent: 'q/ph3' }, { type: 'move', member: 'q/g2', to: 'q/ph3' }, { type: 'reorder', parent: 'q/ph2', phase: 0, members: ['q/cgp', 'q/g2'] },
            { type: 'remove', parent: 'q/ph3', members: ['q/told'] }, { type: 'remove', parent: 'q/ph2', members: ['q/g2', 'q/cgp'] },
            { type: 'removePhaseTodo', phaseTodo: 'q/ph1' }, { type: 'addPhaseTodo', releasePhase: 'phase4' }, { type: 'workType', node: 'q/t3' },
            { type: 'open', key: 'q/t3' }, { type: 'show', key: 'q/cgp' }, { type: 'openProcess' },
        ]) { await p.send(m); }
        const rt = (changes: unknown[]) => `tomAi_updateReleaseTodo ${JSON.stringify({ release: 'app@1.5.0', changes })}`;
        assert.deepEqual(tools(calls), [
            rt([{ op: 'addMember', phaseTodo: 'ph3', member: 't5' }]),
            rt([{ op: 'moveMember', member: 'g2', to: 'ph3' }]),
            rt([{ op: 'reorder', phaseTodo: 'ph2', phase: 0, members: ['cgp', 'g2'] }]),
            rt([{ op: 'removeMember', phaseTodo: 'ph3', member: 'told' }]),
            rt([{ op: 'removeMember', phaseTodo: 'ph2', member: 'g2' }, { op: 'removeMember', phaseTodo: 'ph2', member: 'cgp' }]),
            rt([{ op: 'removePhaseTodo', phaseTodo: 'ph1' }]),
            rt([{ op: 'addPhaseTodo', releasePhase: 'phase4' }]),
            `tomAi_updateQuestTodo ${JSON.stringify({ questId: 'q', todoId: 't3', updates: { work_type: 'tom_dev' } })}`,
        ]);
        assert.ok(calls.includes('confirm Remove 2 members from q/ph2'), 'several at once ask you');
        assert.deepEqual(calls.filter((c) => /^(open|show|process)/.test(c)), ['open q/t3', 'show core/cg', 'process']);
        const declined = world({ confirm: false });
        declined.pages.open('app@1.5.0', 'q');
        await declined.panels[0].send({ type: 'ready' });
        await declined.panels[0].send({ type: 'remove', parent: 'q/ph2', members: ['q/g2', 'q/cgp'] });
        assert.deepEqual(tools(declined.calls), [], 'declined: nothing written');
    });

    test('RTH-3: a refused edit shows its reason on the node', async () => {
        const { pages, panels, calls } = world({ refuseTool: 'tomAi_updateReleaseTodo' });
        pages.open('app@1.5.0', 'q');
        const p = panels[0];
        await p.send({ type: 'ready' });
        await p.send({ type: 'move', member: 'q/t3', to: 'q/ph1' });
        assert.deepEqual(tools(calls), [], 'the rule refuses before a tool runs');
        assert.deepEqual((p.posted.at(-1) as { refused?: unknown }).refused, { key: 'q/t3', reason: 'q/t3 depends on q/g2, a member of a later phase: a dependency points only to members of earlier phases' });
        await p.send({ type: 'move', member: 'q/g2', to: 'q/ph3' });
        assert.equal(tools(calls).length, 1);
        assert.deepEqual((p.posted.at(-1) as { type?: string; refused?: unknown }), { type: 'tree', header: (p.posted.at(-1) as { header: unknown }).header, tree: (p.posted.at(-1) as { tree: unknown }).tree, refused: { key: 'q/g2', reason: 'the file changed since it was read' } }, 'the tree read again, the reason shown');
    });

    test('RTH-4: the todo panel\'s release todo row opens the page', () => {
        const files = releaseTodosFixture();
        const find = (quest: string, id: string) => (files[quest]?.['todos.q.todo.yaml'] ?? []).find((t) => t.id === id);
        assert.deepEqual(releaseTargetOf({ questId: 'q', todoId: 'rel' }, find, 'w'), { ref: 'app@1.5.0', quest: 'q' });
        assert.deepEqual(releaseTargetOf({ questId: 'q', todoId: 't3' }, find, 'w'), { error: 'q/t3 is no release todo.' });
        assert.deepEqual(releaseTargetOf('app@1.5.0', find, 'w'), { ref: 'app@1.5.0', quest: 'w' });
        assert.deepEqual(releaseTargetOf({ release: 'app@1.5.0', quest: 'q' }, find, 'w'), { ref: 'app@1.5.0', quest: 'q' });
        assert.equal(releaseTargetOf(undefined, find, 'w'), undefined);
    });
});
