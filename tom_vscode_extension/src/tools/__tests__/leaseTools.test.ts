/**
 * The lease tools (collab_execution 06_cex6, tools/lease-tools.ts) over fake ports, an in-memory lease table and a
 * fake clock.
 *
 *   LTOOL-1 tomAi_claimLeases claims at once for the calling item, recorded with the item's leases (scope tool)
 *   LTOOL-2 its refusals: outside the queue, no resources, no reason, a wait out of range, a resource the notation refuses
 *   LTOOL-3 the wait: tried again until the other run's lease is gone; after 15 minutes `timeout` naming the holder,
 *           nothing claimed; wait start and end in the resource log
 *   LTOOL-3b (leasewait1) the timed-out claim handed over to the item: `handedOver: true` with the holder, the agent told
 *           to end its turn (no follow-up, no blocked todo); the hand-over names the resources, the reason, the item's
 *           todo and the time; an item that cannot take it over: the plain timeout
 *   LTOOL-4 tomAi_releaseLeases: all, some, one not held; outside the queue
 *   LTOOL-5 tomAi_listLeases: the item's leases; a repository's table with the stale ones marked; an unknown or
 *           unreadable repository
 *   LTOOL-6 tomAi_claimReleaseLease (02b_rcy5): claims for the item's release todo, its lane and todo the holder; a second
 *           release of the line refused naming the holder; an item whose todo's variables name another line or product
 *           refused; an emergency claims none; `release: true` gives it back; no item, no release todo; the release
 *           lease in a repository's table with its release todo and lane
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
const stubbed = installVscodeStub({ workspaceFolders: [] });
after(() => { stubbed.restore(); });

import { claimLeasesImpl, claimReleaseLeaseImpl, listLeasesImpl, releaseLeasesImpl, type LeaseToolDeps, type ReleaseLeaseTodo, type ReleaseLeaseToolDeps } from '../lease-tools.js';
import type { ReleaseLeasePorts } from '../../services/releaseLease.js';
import type { HeldLeases, LeaseWork, QueueLeasePorts } from '../../services/queueLeases.js';
import { configureResourceLog, resourceLog } from '../../services/resourceLog.js';
import { claimInTable, emptyLeaseTable, releaseInTable, type LeaseHolder, type LeaseTable } from '../../utils/leaseTable.js';
import { withTiming } from './_timing.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-lease-tools-'));
after(() => { configureResourceLog(undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });
configureResourceLog(path.join(SANDBOX, 'resource-log.jsonl'));

const R = 'git://github.com/o/app';
const OTHER: LeaseHolder = { machine: 'bomber', window: 'w-2', quest: 'q2', run: 'r9', item: 'x9', todo: 't9' };
let clock = new Date('2026-12-11T09:00:00Z');
let table: LeaseTable = emptyLeaseTable();
let n = 0;
const sleeps: number[] = [];
const work: LeaseWork = { held: [] };
/** What happens at each sleep: the other run may give its lease back. */
let onSleep: (totalMs: number) => void = () => undefined;

const ports: QueueLeasePorts = {
    claim: async (resources, holder) => {
        const r = claimInTable(table, holder, resources, 'work', clock, `l-${++n}`);
        if (!r.ok) { return { ok: false, claimed: [], conflicts: r.conflicts, failures: [], notCoordinated: [] }; }
        table = r.table;
        return { ok: true, claimed: [{ repository: R, lease: r.lease }], conflicts: [], failures: [], notCoordinated: [] };
    },
    check: async () => ({ conflicts: [], failures: [], notCoordinated: [] }),
    release: async (holder, _repos, resources) => { table = releaseInTable(table, holder, resources).table; return { failures: [] }; },
    needs: () => ({ resources: [], source: 'none', unknownPackages: [] }),
    flags: () => ({}),
    leaseSwitch: () => ({ on: true, source: 'run' }),
    mode: () => 'main',
    holderBase: () => ({ machine: 'mbp', window: 'w-1' }),
    now: () => clock,
};
let inQueue = true;
const deps: LeaseToolDeps = {
    ports: () => ports,
    item: () => (inQueue ? { id: 'i1', quest: 'q1', run: 'r1' } : undefined),
    record: (_id, held: HeldLeases) => { work.held.push(held); },
    release: async (_id, resources) => {
        const out: string[] = [];
        for (const h of work.held.filter((x) => x.scope === 'tool')) {
            const going = resources ? h.resources.filter((r) => resources.includes(r)) : h.resources;
            await ports.release(h.holder, h.repositories, resources ? going : undefined);
            out.push(...going);
            h.resources = h.resources.filter((r) => !going.includes(r));
        }
        work.held = work.held.filter((h) => h.resources.length);
        return out;
    },
    leaseWork: () => work,
    readTable: async (key) => (key === R ? { ok: true, repository: key, table } : { ok: false, repository: key, code: 'gitError', error: 'fatal: could not read from remote repository' }),
    repositoryKey: (ref) => (ref === 'app' || ref.startsWith(R) ? R : ref.startsWith('git://') ? ref.replace(/#.*$/, '') : undefined),
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock = new Date(clock.getTime() + ms); onSleep(sleeps.reduce((a, b) => a + b, 0)); },
};
const call = async (fn: Promise<string>): Promise<Json> => JSON.parse(await fn);
const fresh = (): void => { table = emptyLeaseTable(); work.held = []; sleeps.length = 0; onSleep = () => undefined; inQueue = true; };

describe('the lease tools', () => {
    test('LTOOL-1: a claim at once', async () => {
        fresh();
        const r = await call(withTiming('tomAi_claimLeases:typical', () => claimLeasesImpl(deps, { resources: [`${R}#tools/`, 'git://GitHub.com/o/app.git#docs/x.md'], reason: 'the build script needs a fix' })));
        assert.deepEqual([r.ok, r.claimed, r.waitedMinutes], [true, [`${R}#tools/`, `${R}#docs/x.md`], 0]);
        assert.deepEqual(work.held.map((h) => [h.scope, h.holder.item, h.holder.todo, h.resources]), [['tool', 'i1', null, [`${R}#tools/`, `${R}#docs/x.md`]]]);
        assert.deepEqual(sleeps, []);
    });

    test('LTOOL-2: the refusals', async () => {
        fresh();
        const code = async (input: Json): Promise<string> => (await call(claimLeasesImpl(deps, input))).code;
        assert.equal(await code({ resources: [], reason: 'x' }), 'noResources');
        assert.equal(await code({ resources: [`${R}#a/`], reason: '  ' }), 'noReason');
        assert.equal(await code({ resources: [`${R}#a/`], reason: 'x', waitMinutes: 16 }), 'invalidWait');
        assert.equal(await code({ resources: [`${R}#a/`], reason: 'x', waitMinutes: -1 }), 'invalidWait');
        const bad = await call(claimLeasesImpl(deps, { resources: ['owner/repo/**/*.dart'], reason: 'x' }));
        assert.deepEqual([bad.code, bad.resource], ['invalidResource', 'owner/repo/**/*.dart']);
        inQueue = false;
        assert.equal(await code({ resources: [`${R}#a/`], reason: 'x' }), 'noItem');
        assert.deepEqual(table.leases, [], 'nothing claimed by a refusal');
    });

    test('LTOOL-3: the 15-minute wait', async () => {
        fresh();
        const otherClaim = claimInTable(table, OTHER, [`${R}#busy/`], 'work', clock, 'l-other');
        assert.ok(otherClaim.ok);
        table = otherClaim.table;
        // The other run gives it back after ten minutes.
        onSleep = (total) => { if (total >= 10 * 60_000) { table = releaseInTable(table, OTHER).table; } };
        const got = await call(claimLeasesImpl(deps, { resources: [`${R}#busy/x.dart`], reason: 'a fix in busy/' }));
        assert.equal(got.ok, true, JSON.stringify(got));
        assert.ok(got.waitedMinutes >= 10 && got.waitedMinutes < 13, String(got.waitedMinutes));
        for (const [i, base] of [30, 60, 120].entries()) {
            assert.ok(sleeps[i] >= base * 1000 && sleeps[i] < (base + 5) * 1000, `tried again after ${base} s plus jitter below 5 s: ${sleeps[i]}`);
        }
        // Never given back: after 15 minutes the claim fails, naming the holder.
        fresh();
        const held = claimInTable(table, OTHER, [`${R}#busy/`], 'work', clock, 'l-other2');
        assert.ok(held.ok);
        table = held.table;
        const before = clock.getTime();
        const r = await call(claimLeasesImpl(deps, { resources: [`${R}#busy/y`], reason: 'more work' }));
        assert.deepEqual([r.ok, r.code], [false, 'timeout']);
        assert.equal(clock.getTime() - before, 15 * 60_000, 'gave up at exactly the limit');
        assert.match(r.error, /Not claimed within 15 minutes: .*held by q2\/r9\/t9 on bomber.*record a follow-up/);
        assert.deepEqual(r.heldBy.map((h: Json) => [h.resource, h.held, h.stale]), [[`${R}#busy/y`, `${R}#busy/`, false]]);
        assert.deepEqual(work.held, [], 'nothing claimed');
        const short = await call(claimLeasesImpl(deps, { resources: [`${R}#busy/z`], reason: 'quick', waitMinutes: 0 }));
        assert.equal(short.code, 'timeout', 'waitMinutes 0: one try');
        const kinds = resourceLog()!.entries({}).map((e) => e.kind);
        assert.ok(kinds.filter((k) => k === 'wait-start').length >= 2 && kinds.includes('wait-end'), JSON.stringify(kinds));
    });

    test('LTOOL-3b: the timed-out claim handed over to the item', async () => {
        fresh();
        const held = claimInTable(table, OTHER, [`${R}#busy/`], 'work', clock, 'l-other3');
        assert.ok(held.ok);
        table = held.table;
        const handed: Json[] = [];
        let accept = true;
        const withHandOver: LeaseToolDeps = {
            ...deps,
            item: () => ({ id: 'i1', quest: 'q1', run: 'r1', todo: 't1' }),
            handOver: (id, h) => { handed.push({ id, ...h }); return accept; },
        };
        const r = await call(claimLeasesImpl(withHandOver, { resources: [`${R}#busy/y`], reason: 'the schema file', waitMinutes: 0 }));
        assert.deepEqual([r.ok, r.code, r.handedOver], [false, 'timeout', true]);
        assert.match(r.error, /held by q2\/r9\/t9 on bomber.*handed over to the queue: do not edit .*busy\/y, do not set the todo blocked and do not record a follow-up/);
        assert.match(r.error, /end your turn with a short note.*Proceed anyway.*sends your prompt again in this session/);
        assert.deepEqual(r.heldBy.map((h: Json) => h.held), [`${R}#busy/`]);
        assert.deepEqual(handed, [{ id: 'i1', resources: [`${R}#busy/y`], reason: 'the schema file', todo: 't1', at: clock.toISOString() }]);
        assert.deepEqual(work.held, [], 'nothing claimed by the tool');
        accept = false;
        const plain = await call(claimLeasesImpl(withHandOver, { resources: [`${R}#busy/y`], reason: 'again', waitMinutes: 0 }));
        assert.equal(plain.handedOver, undefined);
        assert.match(plain.error, /record a follow-up/, 'not taken over: the plain timeout');
    });

    test('LTOOL-4: release', async () => {
        fresh();
        await claimLeasesImpl(deps, { resources: [`${R}#a/`, `${R}#b/`], reason: 'x' });
        const some = await call(withTiming('tomAi_releaseLeases:typical', () => releaseLeasesImpl(deps, { resources: [`${R}#a/`, `${R}#c/`] })));
        assert.deepEqual([some.ok, some.released, some.notHeld], [true, [`${R}#a/`], [`${R}#c/`]]);
        assert.deepEqual(table.leases.flatMap((l) => l.resources), [`${R}#b/`]);
        const all = await call(releaseLeasesImpl(deps, {}));
        assert.deepEqual([all.released, table.leases], [[`${R}#b/`], []]);
        assert.equal((await call(releaseLeasesImpl(deps, { resources: ['no resource'] }))).code, 'invalidResource');
        inQueue = false;
        assert.equal((await call(releaseLeasesImpl(deps, {}))).code, 'noItem');
    });

    test('LTOOL-5: list', async () => {
        fresh();
        await claimLeasesImpl(deps, { resources: [`${R}#a/`], reason: 'x' });
        work.notProtected = [`${R}#z/`];
        const mine = await call(withTiming('tomAi_listLeases:typical', () => listLeasesImpl(deps, {})));
        assert.deepEqual([mine.ok, mine.item, mine.held.map((h: Json) => [h.scope, h.resources]), mine.notProtected], [true, 'i1', [['tool', [`${R}#a/`]]], [`${R}#z/`]]);
        delete work.notProtected;
        const otherClaim = claimInTable(table, OTHER, [`${R}#busy/`], 'work', new Date(clock.getTime() - 45 * 60_000), 'l-old');
        assert.ok(otherClaim.ok);
        table = otherClaim.table;
        const repo = await call(listLeasesImpl(deps, { repository: 'app' }));
        assert.deepEqual([repo.repository, repo.count], [R, 2]);
        assert.deepEqual(repo.leases.map((l: Json) => [l.holder.item, l.stale]), [['i1', false], ['x9', true]]);
        assert.match(repo.leases[1].holderText, /^q2\/r9\/t9 on bomber since /);
        assert.equal((await call(listLeasesImpl(deps, { repository: 'nowhere' }))).code, 'unknownRepository');
        assert.deepEqual(await call(listLeasesImpl(deps, { repository: 'git://github.com/o/other' })), { ok: false, code: 'gitError', error: 'fatal: could not read from remote repository', repository: 'git://github.com/o/other' });
        inQueue = false;
        assert.equal((await call(listLeasesImpl(deps, {}))).code, 'noItem');
    });

    test('LTOOL-6: tomAi_claimReleaseLease', async () => {
        fresh();
        const NAMED = 'git://github.com/o/root';
        let named = emptyLeaseTable();
        let window = 'w-1';
        const rports: ReleaseLeasePorts = {
            store: {
                claim: async (resources, holder) => {
                    const r = claimInTable(named, holder, resources, 'work', clock, `r-${++n}`);
                    if (!r.ok) { return { ok: false, claimed: [], conflicts: r.conflicts, failures: [], notCoordinated: [] }; }
                    named = r.table;
                    return { ok: true, claimed: [{ repository: NAMED, lease: r.lease }], conflicts: [], failures: [], notCoordinated: [] };
                },
                release: async (holder, _repos, resources) => { const r = releaseInTable(named, holder, resources); named = r.table; return { released: r.released, failures: [] }; },
                read: async (key) => ({ ok: true, repository: key, table: named }),
            },
            namedRepository: () => NAMED,
            holderBase: () => ({ machine: 'mbp', window }),
            now: () => clock,
        };
        /* eslint-disable @typescript-eslint/naming-convention -- the tom_specs entry's variable names */
        const todos: Record<string, ReleaseLeaseTodo> = {
            rel1: { release: 'tom_uam@1.2.0', groupKind: 'release', specs: { run: 'rel-tom_uam-1_2_0', variables: { 'release-version': '1.2.0', 'release-line': '1.x' } } },
            rel2: { release: 'tom_uam@1.3.0', groupKind: 'release', specs: { run: 'rel-tom_uam-1_3_0', variables: { 'release-version': '1.3.0' } } },
            emg: { release: 'tom_uam@1.1.1', groupKind: 'release', specs: { run: 'rel-tom_uam-1_1_1', variables: { 'release-version': '1.1.1', 'release-kind': 'emergency' } } },
            plain: {},
        };
        /* eslint-enable @typescript-eslint/naming-convention */
        let itemTodo = 'rel1';
        const rdeps: ReleaseLeaseToolDeps = {
            ports: () => rports,
            item: () => (inQueue ? { id: 'i1', quest: 'q1', run: 'r1' } : undefined),
            releaseTodoOf: () => ({ quest: 'q1', todoId: itemTodo }),
            releaseTodo: (_q, id) => todos[id],
        };
        const claimed = await call(withTiming('tomAi_claimReleaseLease:typical', () => claimReleaseLeaseImpl(rdeps, { product: 'tom_uam', line: '1.x' })));
        assert.deepEqual([claimed.ok, claimed.claimed, claimed.releaseTodo, claimed.lane], [true, 'named://release/tom_uam@1.x', 'rel1', 'rel-tom_uam-1_2_0']);
        assert.deepEqual([named.leases[0].holder.run, named.leases[0].holder.todo, named.leases[0].holder.item], ['rel-tom_uam-1_2_0', 'rel1', null]);

        itemTodo = 'rel2';
        window = 'w-2';
        const held = await call(claimReleaseLeaseImpl(rdeps, { product: 'tom_uam', line: '1' }));
        assert.deepEqual([held.ok, held.code, held.holder.releaseTodo, held.holder.lane], [false, 'held', 'rel1', 'rel-tom_uam-1_2_0'], 'a second release of the line, refused naming the holder');

        itemTodo = 'rel1';
        const otherLine = await call(claimReleaseLeaseImpl(rdeps, { product: 'tom_uam', line: '2.x' }));
        assert.deepEqual([otherLine.code, otherLine.line], ['releaseMismatch', '1.x'], 'the todo\'s variables name another line');
        assert.equal((await call(claimReleaseLeaseImpl(rdeps, { product: 'tom_sqm', line: '1.x' }))).code, 'releaseMismatch', 'another product');
        assert.equal((await call(claimReleaseLeaseImpl(rdeps, { product: 'tom_uam', line: 'next' }))).code, 'invalidLine');

        itemTodo = 'emg';
        const emergency = await call(claimReleaseLeaseImpl(rdeps, { product: 'tom_uam', line: '1.x' }));
        assert.deepEqual([emergency.ok, emergency.emergency, emergency.claimed], [true, true, false], 'an emergency claims none, beside the line\'s release');

        const listed = await call(listLeasesImpl({ ...deps, readTable: async (key) => ({ ok: true, repository: key, table: named }), repositoryKey: () => NAMED }, { repository: '.' }));
        assert.deepEqual(listed.leases[0].release, { product: 'tom_uam', line: '1.x', releaseTodo: 'rel1', lane: 'rel-tom_uam-1_2_0' });

        itemTodo = 'rel1';
        window = 'w-1';
        const back = await call(claimReleaseLeaseImpl(rdeps, { product: 'tom_uam', line: '1.x', release: true }));
        assert.deepEqual([back.ok, back.released, named.leases], [true, true, []]);

        itemTodo = 'plain';
        assert.equal((await call(claimReleaseLeaseImpl(rdeps, { product: 'tom_uam', line: '1.x' }))).code, 'noReleaseTodo');
        inQueue = false;
        assert.equal((await call(claimReleaseLeaseImpl(rdeps, { product: 'tom_uam', line: '1.x' }))).code, 'noItem');
    });
});
