/**
 * AGENT COLLABORATION's logic (handlers/agentCollaboration-handler.ts, collab_execution 10_cex1), the stores stubbed.
 *
 *   ACH-1 the view posted on ready, the selection kept across a redraw
 *   ACH-2 Answer (as the addressee, the text asked), Revoke (confirmed), Set parent… (picked), the release links
 *   ACH-3 without the collaboration running: an empty picker
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { AgentCollaborationView, type AgentCollaborationDeps } from '../agentCollaboration-handler.js';
import { collabInput } from '../../utils/__tests__/_agentCollabFixture.js';
import type { AgentCollabViewModel } from '../../utils/agentCollabView.js';

function world(o: { running?: boolean; confirm?: boolean } = {}) {
    const posted: Array<{ type: string; view: AgentCollabViewModel }> = [];
    const calls: string[] = [];
    const deps: AgentCollaborationDeps = {
        input: () => (o.running === false ? undefined : collabInput()),
        post: (m) => posted.push(m as { type: string; view: AgentCollabViewModel }),
        askText: async () => 'phase 4',
        pickParent: async (_g, candidates) => { calls.push(`candidates ${candidates.join(',')}`); return 'default'; },
        confirm: async () => o.confirm ?? true,
        answerExchange: (id, text) => { calls.push(`answer ${id} ${text}`); return { ok: true }; },
        revoke: (g) => { calls.push(`revoke ${g.name}`); },
        setParent: (q, n, p) => { calls.push(`parent ${q}/${n} ${p}`); return { ok: true }; },
        showRelease: async (r, q) => { calls.push(`releases ${r} ${q}`); },
        openExplorer: async (r, q) => { calls.push(`explorer ${r} ${q}`); },
        showError: (t) => { calls.push(`error ${t}`); },
    };
    return { view: new AgentCollaborationView(deps), posted, calls };
}

describe('AGENT COLLABORATION logic (10_cex1)', () => {
    test('ACH-1: posted, the selection kept', async () => {
        const { view, posted } = world();
        await view.handle({ type: 'ready' });
        assert.equal(posted[0].view.group?.name, 'default', 'the first group');
        await view.handle({ type: 'select', quest: 'q', name: 'app@1.5.0' });
        await view.handle({ type: 'refresh' });
        assert.equal(posted.at(-1)?.view.group?.name, 'app@1.5.0');
    });

    test('ACH-2: the actions', async () => {
        const { view, calls } = world();
        await view.handle({ type: 'ready' });
        await view.handle({ type: 'answer', id: 'x1' });
        await view.handle({ type: 'revoke', quest: 'q', name: 'app@1.5.0' });
        await view.handle({ type: 'setParent', quest: 'uam', name: 'app@1.5.0/uam' });
        await view.handle({ type: 'showRelease', release: 'app@1.5.0', quest: 'q' });
        await view.handle({ type: 'openExplorer', release: 'app@1.5.0', quest: 'q' });
        assert.deepEqual(calls, [
            'answer x1 phase 4', 'revoke app@1.5.0', 'candidates default,app@1.5.0,app@1.5.0/core', 'parent uam/app@1.5.0/uam default',
            'releases app@1.5.0 q', 'explorer app@1.5.0 q',
        ]);
        const declined = world({ confirm: false });
        await declined.view.handle({ type: 'ready' });
        await declined.view.handle({ type: 'revoke', quest: 'q', name: 'app@1.5.0' });
        assert.deepEqual(declined.calls, []);
    });

    test('ACH-3: not running here', async () => {
        const { view, posted } = world({ running: false });
        await view.handle({ type: 'ready' });
        assert.deepEqual(posted, [{ type: 'state', view: { picker: [] } }]);
    });
});
