/**
 * The agent exchange store (collab_execution 07_cex1, services/agentExchanges.ts) in a scratch folder.
 *
 *   AXCH-1 the fold: ask → delivered → answer; a tell closed; a second answer and an event after close change nothing;
 *          events of a cut exchange left out
 *   AXCH-2 the store: ids `x-<yymmdd>-<n>` counting per day; answering twice refused with the state; only the addressee
 *          answers; a tell takes no answer; close; the open exchanges of a run
 *   AXCH-3 the cap: the last exchanges kept, an open one never cut, the ids going on after a cut
 *   AXCH-4 the groups file changed under its lock; a refusal writes nothing
 *   AXCH-5 two windows on one store: what one writes the other reads, and its watcher sees it
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { AgentExchangeStore, capExchangeEvents, foldExchanges, nextExchangeId, watchAgentExchanges, type ExchangeEvent } from '../agentExchanges';
import { claimSupervision, defaultGroupRecord, withGroups, type AgentSupervisor } from '../../utils/agentGroups';

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-agent-exchanges-'));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

let clock = new Date(2026, 11, 11, 10, 0, 0);
const A = { quest: 'uam', run: 'docs' };
const S = { quest: 'uam', run: 'quest-master' };
const draft = (kind: 'ask' | 'tell' | 'wait' = 'ask', text = 'which version?') => ({ kind, from: A, to: S, group: 'default', groupQuest: 'uam', text });
const at = '2026-12-11T09:00:00Z';

describe('the agent exchange store', () => {
    test('AXCH-1: the fold', () => {
        const events: ExchangeEvent[] = [
            { id: 'x-1', at, type: 'ask', from: A, to: S, group: 'default', groupQuest: 'uam', text: 'q?' },
            { id: 'x-2', at, type: 'tell', from: S, to: A, group: 'default', groupQuest: 'uam', text: 'fyi', urgent: true },
            { id: 'x-1', at, type: 'delivered', how: 'queued' },
            { id: 'x-1', at, type: 'delivered', how: 'urgent' },
            { id: 'x-1', at, type: 'answer', by: S, text: '1.2.0' },
            { id: 'x-1', at, type: 'answer', by: S, text: 'again' },
            { id: 'x-2', at, type: 'close', reason: 'handled' },
            { id: 'x-2', at, type: 'delivered', how: 'inbox' },
            { id: 'x-0', at, type: 'answer', by: S, text: 'its opening was cut' },
        ];
        const [x1, x2] = foldExchanges(events);
        assert.deepEqual([x1.state, x1.delivered?.how, x1.answer?.text, x1.urgent], ['answered', 'queued', '1.2.0', false]);
        assert.deepEqual([x2.state, x2.closed?.reason, x2.delivered, x2.urgent], ['closed', 'handled', undefined, true]);
        assert.equal(foldExchanges(events).length, 2);
    });

    test('AXCH-2: the store', () => {
        const store = new AgentExchangeStore(path.join(SANDBOX, 'two'), { now: () => clock });
        const x = store.open(draft());
        assert.equal(x.id, 'x-261211-1');
        assert.equal(store.open(draft('wait')).id, 'x-261211-2');
        assert.deepEqual(store.openTo(S).map((e) => e.id), ['x-261211-1', 'x-261211-2'], 'oldest first');
        assert.ok(store.delivered(x.id, 'queued').ok);
        const wrong = store.answer(x.id, A, 'me?');
        assert.equal(!wrong.ok && wrong.code, 'notTheAddressee');
        const ok = store.answer(x.id, S, '1.2.0', { version: '1.2.0' });
        assert.ok(ok.ok && ok.exchange.state === 'answered' && (ok.exchange.answer?.data as { version: string }).version === '1.2.0');
        const twice = store.answer(x.id, S, 'again');
        assert.ok(!twice.ok && twice.code === 'notOpen' && twice.state === 'answered', 'answering twice: refused with the state');
        const tell = store.open(draft('tell', 'the lease is gone'));
        assert.equal((store.answer(tell.id, S, 'ok') as { code?: string }).code, 'tellHasNoAnswer');
        assert.ok(store.close(tell.id, 'handled').ok);
        assert.equal((store.close(tell.id, 'again') as { code?: string }).code, 'notOpen');
        assert.equal((store.answer('x-261211-99', S, 'x') as { code?: string }).code, 'unknownExchange');
        clock = new Date(2026, 11, 12, 8, 0, 0);
        assert.equal(store.open(draft()).id, 'x-261212-1', 'a new day counts from 1');
        assert.deepEqual(store.openTo(S).map((e) => e.id), ['x-261211-2', 'x-261212-1']);
        clock = new Date(2026, 11, 11, 10, 0, 0);
    });

    test('AXCH-3: the cap', () => {
        const store = new AgentExchangeStore(path.join(SANDBOX, 'cap'), { now: () => clock, cap: 5, slack: 2 });
        const first = store.open(draft('ask', 'stays open'));
        for (let i = 0; i < 9; i++) { const x = store.open(draft('tell', `t${i}`)); store.close(x.id, 'handled'); }
        const kept = store.exchanges();
        assert.ok(kept.length <= 5 + 2 + 1, `cut to the cap (kept ${kept.length})`);
        assert.equal(kept[0].id, first.id, 'an open exchange is never cut');
        assert.equal(kept[kept.length - 1].id, 'x-261211-10');
        assert.equal(store.open(draft()).id, 'x-261211-11', 'the ids go on after a cut');
        const events = store.events();
        assert.equal(capExchangeEvents(events, 100), events, 'nothing to cut: the same list');
        assert.equal(nextExchangeId([], clock), 'x-261211-1');
    });

    test('AXCH-4: the groups file', () => {
        const store = new AgentExchangeStore(path.join(SANDBOX, 'groups'), { now: () => clock });
        const qm: AgentSupervisor = { ...S, window: 'w-1', session: 'default', since: at };
        assert.ok(store.updateGroups((f) => ({ ok: true, file: withGroups(f, [defaultGroupRecord('uam', qm)]) })).ok);
        const refused = store.updateGroups((f) => claimSupervision(f, 'uam', 'default', { ...qm, run: 'other' }));
        assert.equal(!refused.ok && refused.code, 'supervised');
        assert.equal(store.groups().groups[0].supervisor?.run, 'quest-master', 'a refusal wrote nothing');
        assert.ok(!fs.existsSync(`${store.groupsFile}.lock`), 'the lock is given back');
    });

    test('AXCH-5: two windows on one store', async () => {
        const dir = path.join(SANDBOX, 'shared');
        const w1 = new AgentExchangeStore(dir, { now: () => clock });
        const w2 = new AgentExchangeStore(dir, { now: () => clock });
        const seen: Array<{ groups: boolean; exchanges: boolean }> = [];
        const stop = watchAgentExchanges(w2, (what) => { seen.push(what); }, { sweepMs: 20 });
        try {
            const x = w1.open(draft());
            assert.equal(w2.exchange(x.id)?.text, 'which version?', 'the other window reads it');
            const answered = w2.answer(x.id, S, '1.2.0');
            assert.ok(answered.ok);
            assert.equal(w1.exchange(x.id)?.state, 'answered');
            w1.updateGroups((f) => ({ ok: true, file: withGroups(f, [defaultGroupRecord('uam')]) }));
            const deadline = Date.now() + 2_000;
            while (!(seen.some((s) => s.exchanges) && seen.some((s) => s.groups)) && Date.now() < deadline) { await new Promise((r) => setTimeout(r, 20)); }
            assert.ok(seen.some((s) => s.exchanges) && seen.some((s) => s.groups), 'the watcher saw both files change');
            assert.deepEqual(w2.groups().groups.map((g) => g.name), ['default']);
        } finally { stop(); }
    });
});
