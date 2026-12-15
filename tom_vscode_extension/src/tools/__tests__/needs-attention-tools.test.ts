/**
 * tomAi_needsAttention (needattn1; tools/needs-attention-tools.ts) over the real store in a folder of its own; the
 * ports' clock and sleep are the test's, and a "window" answers through the store as a click does.
 *
 *   NAT-1 post (notify): the item in the store with its source, the notice told once, answered at once; refusals
 *         (op, title, a bad action, the timeout) write nothing
 *   NAT-2 post (wait): blocks, as the turn's wait for the user, until the answer is written; answers the action's
 *         label, kind, time and who; the item is closed then
 *   NAT-3 a wait ends on Dismiss (`dismissed`), on the item closed by someone else (`closed`) and on the deadline
 *         (`timedOut`, the item closed); without `timeoutMinutes` it waits on
 *   NAT-4 list (open; `includeClosed`), get (text, actions, answer), close (`alreadyClosed` the second time); an
 *         unknown or missing id is refused
 *   NAT-5 the definition: registered among the tools, in the User Interaction category and the always-listed names,
 *         allowed in plan mode, always on whatever the role type and never deferred (the shared rules name it,
 *         reporting_to_the_user.md); the live source names this host and the tool
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({});

import * as store from '../../services/attentionStore.js';
import { NEEDS_ATTENTION_TOOL, liveNeedsAttentionPorts, needsAttentionImpl, type NeedsAttentionPorts } from '../needs-attention-tools.js';
import { withTiming } from './_timing.js';
import { ALL_SHARED_TOOLS } from '../tool-executors.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { PLAN_MODE_ALLOWED_TOOLS } from '../planning-tools.js';
import { ALWAYS_ON_TOOLS } from '../../utils/roleTypes.js';
import { DEFAULT_CORE_TOOLS } from '../../utils/toolSelection.js';

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'needs-attention-tool-')));
store.setAttentionRoot(ROOT);
after(() => { store.setAttentionRoot(undefined); fs.rmSync(ROOT, { recursive: true, force: true }); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** Ports over the real store: a manual clock; each sleep runs `onSleep` (the user acting meanwhile). */
function ports(onSleep: (n: number) => void = () => undefined): NeedsAttentionPorts & { toldIds: string[]; waits: number; clock: { t: number } } {
    const clock = { t: Date.parse('2026-12-15T10:00:00Z') };
    let sleeps = 0;
    const p = {
        waits: 0,
        clock,
        source: () => ({ host: 'mbp', quest: 'q1', run: 'r1', script: 'tomAi_needsAttention', pid: 7 }),
        post: (post: Json) => store.postAttentionItem(post),
        list: (includeClosed: boolean) => store.listAttentionItems({ includeClosed }),
        get: (id: string) => store.readAttentionEntry(id),
        close: (id: string) => store.closeAttentionItem(id),
        answer: (id: string) => store.readAttentionAnswer(id),
        waiting: async <T>(fn: () => Promise<T>): Promise<T> => { p.waits++; return fn(); },
        sleep: async (ms: number) => { clock.t += ms; onSleep(++sleeps); },
        now: () => clock.t,
    };
    const toldIds: string[] = [];
    return Object.assign(p, { toldIds, told: (item: Json) => { toldIds.push(item.id); } }) as Json;
}
const told = (p: Json): string[] => p.toldIds;
/** The tool's answer, untyped for the assertions. */
const call = (p: NeedsAttentionPorts, input: Json): Promise<Json> => needsAttentionImpl(p, input);
const ACTIONS = [{ id: 'retry', label: 'Retry', kind: 'answer' }, { id: 'clear', label: 'Clear the lock', kind: 'run', command: 'rm -f lock' }];
/** The open item's id (the only one). */
const openId = (): string => store.listAttentionItems()[0]?.item.id ?? '';

describe('tomAi_needsAttention', () => {
    test('NAT-1: post (notify) and refusals', async () => {
        const p = ports();
        const r = await withTiming('tomAi_needsAttention:typical', async () => call(p, { title: 'Run the migration', text: 'Only **you** can: it needs sudo.', actions: [{ id: 'c', label: 'Copy', kind: 'copy', command: 'sudo migrate' }] }));
        assert.equal(r.ok, true);
        assert.equal(r.mode, 'notify');
        const entry = store.readAttentionEntry(String(r.id))!;
        assert.deepEqual([entry.item.title, entry.item.mode, entry.item.source.script, entry.item.actions[0].command], ['Run the migration', 'notify', 'tomAi_needsAttention', 'sudo migrate']);
        assert.deepEqual(told(p), [r.id], 'USER NOTIFICATIONS told');
        assert.equal(p.waits, 0, 'notify does not wait');
        const before = fs.readdirSync(store.attentionItemsDir()).length;
        assert.equal((await call(p, { op: 'nope' as never })).code, 'invalidOp');
        assert.equal((await call(p, { title: '' })).code, 'missingTitle');
        const bad = await call(p, { title: 'T', actions: [{ id: 'a', label: 'A', kind: 'run' }] });
        assert.equal(bad.code, 'invalidItem');
        assert.match(String(bad.error), /needs `command`/);
        assert.equal((await call(p, { title: 'T', mode: 'wait', timeoutMinutes: -1 })).code, 'invalidTimeout');
        assert.equal(fs.readdirSync(store.attentionItemsDir()).length, before, 'refusals write nothing');
        store.closeAttentionItem(String(r.id));
    });

    test('NAT-2: post (wait) blocks until the answer', async () => {
        const p = ports((n) => { if (n === 3) { store.writeAttentionAnswer(openId(), 'clear', { window: 'w9', host: 'mbp' }, new Date('2026-12-15T10:00:03Z')); } });
        const r = await call(p, { title: 'Stale lock', mode: 'wait', actions: ACTIONS });
        assert.deepEqual(r.answered, { action: 'clear', label: 'Clear the lock', kind: 'run', at: '2026-12-15T10:00:03.000Z', by: { window: 'w9', host: 'mbp' } });
        assert.equal(p.waits, 1, 'as the turn\'s wait for the user');
        assert.equal(p.clock.t, Date.parse('2026-12-15T10:00:03Z'), 'polled once a second');
        assert.equal(store.readAttentionEntry(String(r.id))?.closed, true, 'closed once answered');
        assert.deepEqual(store.listAttentionItems(), []);
    });

    test('NAT-3: Dismiss, closed elsewhere, the deadline', async () => {
        const dismissed = await call(ports((n) => { if (n === 1) { store.writeAttentionAnswer(openId(), 'dismiss', { window: 'w', host: 'h' }); store.closeAttentionItem(openId()); } }), { title: 'D', mode: 'wait', actions: ACTIONS });
        assert.equal(dismissed.dismissed, true);
        const closed = await call(ports((n) => { if (n === 2) { store.closeAttentionItem(openId()); } }), { title: 'C', mode: 'wait', actions: ACTIONS });
        assert.equal(closed.closed, true);
        const late = ports();
        const timed = await call(late, { title: 'T', mode: 'wait', actions: ACTIONS, timeoutMinutes: 2 });
        assert.equal(timed.timedOut, true);
        assert.equal(late.clock.t - Date.parse('2026-12-15T10:00:00Z'), 120_000, 'two minutes');
        assert.equal(store.readAttentionEntry(String(timed.id))?.closed, true);
        // Without a deadline it waits on (here: 600 polls, then answered).
        const patient = ports((n) => { if (n === 600) { store.writeAttentionAnswer(openId(), 'retry', { window: 'w', host: 'h' }); } });
        const r = await call(patient, { title: 'P', mode: 'wait', actions: ACTIONS });
        assert.equal(r.answered.action, 'retry');
    });

    test('NAT-4: list, get, close', async () => {
        const p = ports();
        const a = await call(p, { title: 'A', text: 'text A', actions: ACTIONS });
        const listed = await call(p, { op: 'list' });
        assert.deepEqual(listed.items.map((i: Json) => [i.id, i.title, i.closed, i.actions.map((x: Json) => x.kind)]), [[a.id, 'A', false, ['answer', 'run']]]);
        store.writeAttentionAnswer(String(a.id), 'retry', { window: 'w', host: 'h' });
        const got = await call(p, { op: 'get', id: String(a.id) });
        assert.equal(got.item.text, 'text A');
        assert.equal(got.item.actions[1].command, 'rm -f lock');
        assert.equal(got.item.answer.label, 'Retry');
        assert.deepEqual(await call(p, { op: 'close', id: String(a.id) }), { ok: true, id: a.id, closed: true });
        assert.equal((await call(p, { op: 'close', id: String(a.id) })).alreadyClosed, true);
        assert.equal((await call(p, { op: 'list' })).count, 0);
        assert.ok((await call(p, { op: 'list', includeClosed: true })).count >= 1);
        assert.equal((await call(p, { op: 'get' })).code, 'missingId');
        assert.equal((await call(p, { op: 'close', id: 'nope' })).code, 'unknownItem');
    });

    test('NAT-5: the definition and the live source', async () => {
        assert.equal(NEEDS_ATTENTION_TOOL.name, 'tomAi_needsAttention');
        assert.equal(NEEDS_ATTENTION_TOOL.readOnly, false);
        assert.ok(ALL_SHARED_TOOLS.some((t) => t.name === 'tomAi_needsAttention'), 'registered');
        assert.ok(CATEGORY_MAP['User Interaction'].includes('tomAi_needsAttention'));
        assert.ok(AVAILABLE_LLM_TOOLS.includes('tomAi_needsAttention'));
        assert.ok(PLAN_MODE_ALLOWED_TOOLS.has('tomAi_needsAttention'), 'talking to the user is allowed in plan mode');
        assert.ok(ALWAYS_ON_TOOLS.includes('tomAi_needsAttention'), 'always on, whatever the role type (the shared rules name it)');
        assert.ok(DEFAULT_CORE_TOOLS.includes('tomAi_needsAttention'), 'never deferred');
        const src = liveNeedsAttentionPorts().source();
        assert.deepEqual([src.host, src.script, src.pid], [os.hostname(), 'tomAi_needsAttention', process.pid]);
        const r = JSON.parse(await NEEDS_ATTENTION_TOOL.execute({ op: 'list' }) as string);
        assert.equal(r.ok, true);
    });
});
