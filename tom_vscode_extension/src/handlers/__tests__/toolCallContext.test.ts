/**
 * A tool call's context is its own send's, also while another session of the window runs (qr5):
 * handlers/agent-sdk-transport.ts `bindToCallContext` / `bindHooks`, services/tool-trail.ts `runWithToolTrail`,
 * services/tool-execution-context.ts, handlers/todoFiledByLive.ts.
 *
 *   TC-1 two sends at once — session `idea@collab` with a walk item that claimed a todo, `default@another` with a
 *        plain item — each build their tom-ai tool; the SDK calls each handler from the other send's context (as
 *        it does from the stream an earlier or other send created): each todo filed names its own session, run,
 *        todo and queue item (`filed_by.item`, 09_cex9). Unbound, the handler reads the context it is called from (the misattribution)
 *   TC-2 the tool execution context (source, request id) of two overlapping tool calls: each reads its own
 *   TC-3 the active tool trail: the send's own inside it, the window-wide pointer outside any send
 *   TC-4 the SDK's hook callbacks and canUseTool are bound to the send's context too
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [] });

import { bindHooks, bindToCallContext } from '../agent-sdk-transport.js';
import { liveTodoFiledByContext } from '../todoFiledByLive.js';
import { ToolTrail, getActiveToolTrail, runWithToolTrail, setActiveToolTrail } from '../../services/tool-trail.js';
import { getCurrentToolContext, runWithToolContext } from '../../services/tool-execution-context.js';
import { currentQueueItemId, runAsQueueItem } from '../../services/userWaits.js';
import { buildFiledBy, type TodoFiledBy } from '../../utils/todoOnDone.js';

const NOW = new Date('2026-12-02T15:00:00+01:00');

/** The queue items of the two sends, as the live queue would answer them. */
const ITEMS: Record<string, { run?: string; todoClaim?: { questId: string; todoId: string } }> = {
    walk: { run: 'collab', todoClaim: { questId: 'vscode_extension', todoId: '05b_rdv1_akpu-md-browser-tables-links' } },
    plain: { run: 'another' },
};
const lookup = (id: string) => ITEMS[id] as never;

/** A tom-ai tool that files a todo: its `filed_by`, as tomAi_createQuestTodo writes it. */
const fileTodo = async (): Promise<TodoFiledBy> => {
    await new Promise((r) => setTimeout(r, 5)); // a tool call takes its time; the other send runs meanwhile
    return buildFiledBy(liveTodoFiledByContext(lookup), NOW);
};

/** A send of `session` for queue item `itemId`: its handlers built (and bound) inside its own context. */
async function send<T>(session: string, itemId: string, run: string, build: () => T): Promise<T> {
    return runAsQueueItem(itemId, () => runWithToolTrail(new ToolTrail({ session }), async () => build()), run);
}

describe('a tool call reads its own send\'s context (qr5)', () => {
    test('TCC-1: two sessions at once each file a todo under their own name', async () => {
        const walkTool = await send('idea@collab', 'walk', 'collab', () => bindToCallContext(fileTodo));
        const plainTool = await send('default@another', 'plain', 'another', () => bindToCallContext(fileTodo));
        // The SDK calls each handler from the other send's context, at the same time.
        const [fromWalk, fromPlain] = await Promise.all([
            send('default@another', 'plain', 'another', () => walkTool()),
            send('idea@collab', 'walk', 'collab', () => plainTool()),
        ]);
        assert.deepEqual(await fromWalk, { run: 'collab', session: 'idea', todo: '05b_rdv1_akpu-md-browser-tables-links', item: 'walk', at: '2026-12-02T15:00+01:00' });
        assert.deepEqual(await fromPlain, { run: 'another', session: 'default', item: 'plain', at: '2026-12-02T15:00+01:00' }, 'no todo: the plain item claimed none');
        // Unbound (before qr5): the handler reads the context it is called from — the walk's claim on the plain prompt.
        const unbound = await send('idea@collab', 'walk', 'collab', () => fileTodo());
        const misread = await send('default@another', 'plain', 'another', () => unbound);
        assert.equal(misread.todo, '05b_rdv1_akpu-md-browser-tables-links', 'the control: an unbound call takes the caller\'s context');
        assert.equal(currentQueueItemId(), undefined, 'nothing leaks out of a send');
    });

    test('TCC-2: the tool execution context of overlapping calls', async () => {
        const read = async (requestId: string, wait: number): Promise<string | undefined> =>
            runWithToolContext({ source: 'anthropic', requestId }, async () => {
                await new Promise((r) => setTimeout(r, wait));
                return getCurrentToolContext()?.requestId;
            });
        assert.deepEqual(await Promise.all([read('req-a', 20), read('req-b', 5)]), ['req-a', 'req-b']);
        assert.equal(getCurrentToolContext(), undefined);
        const nested = await runWithToolContext({ source: 'anthropic', requestId: 'outer' }, () =>
            runWithToolContext({ source: 'user', requestId: 'inner' }, async () => getCurrentToolContext()?.requestId));
        assert.equal(nested, 'inner', 'the innermost wins');
    });

    test('TCC-3: the active tool trail', async () => {
        const windowWide = new ToolTrail({ session: 'chat' });
        setActiveToolTrail(windowWide);
        assert.equal(getActiveToolTrail()?.session, 'chat', 'outside a send: the window-wide pointer');
        const inSend = await runWithToolTrail(new ToolTrail({ session: 'idea@collab' }), async () => {
            setActiveToolTrail(new ToolTrail({ session: 'default@another' })); // another send selects its session meanwhile
            await new Promise((r) => setTimeout(r, 1));
            return getActiveToolTrail()?.session;
        });
        assert.equal(inSend, 'idea@collab', 'inside a send: its own, whatever was selected meanwhile');
    });

    test('TCC-4: hook callbacks and canUseTool are bound too', async () => {
        const seen: Array<string | undefined> = [];
        const hook = async (): Promise<unknown> => { seen.push(currentQueueItemId()); return {}; };
        /* eslint-disable @typescript-eslint/naming-convention -- the SDK's hook event names */
        const { hooks, canUseTool } = await send('idea@collab', 'walk', 'collab', () => ({
            hooks: bindHooks({ PostToolUse: [{ hooks: [hook], timeout: 5 }], PreToolUse: [{ matcher: 'Bash', hooks: [hook] }] }),
            canUseTool: bindToCallContext(async () => { seen.push(currentQueueItemId()); return { behavior: 'allow' }; }),
        }));
        /* eslint-enable @typescript-eslint/naming-convention */
        await send('default@another', 'plain', 'another', async () => {
            await hooks.PostToolUse[0].hooks[0]();
            await hooks.PreToolUse[0].hooks[0]();
            await canUseTool();
        });
        assert.deepEqual(seen, ['walk', 'walk', 'walk']);
        assert.equal(hooks.PostToolUse[0].timeout, 5, 'the entries keep their other fields');
        assert.equal(hooks.PreToolUse[0].matcher, 'Bash');
    });

    test.after(() => vscodeStub.restore());
});
