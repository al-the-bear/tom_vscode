/**
 * The release lease (release_cycles 02b_rcy5, services/releaseLease.ts) against local bare remotes, as the lease
 * engine's tests run: the root's repository `root` holds the named resources, `app` and `lib` hold the products'
 * projects; two stores stand for two machines, a fake clock drives staleness.
 *
 *   RLEASE-1 a claim; a second release of the line refused naming the holder (quest, release todo, lane, machine);
 *            the same release claiming again keeps its lease; another line and another product are free
 *   RLEASE-2 the release start: an emergency claims nothing and starts beside the line's release; a refused claim
 *            undoes the start; a version that is none undoes it too
 *   RLEASE-3 released when the release ends: its tom_specs process completed, the release withdrawn, its process reset,
 *            the release todo deleted — each a resource log entry; an active release keeps its lease, another
 *            window's is not touched
 *   RLEASE-4 a stale lease still refuses until the user frees it
 *   RLEASE-5 a release's todos claim its product's projects' repositories: a project in two products makes their
 *            releases' todos wait for each other, a product elsewhere does not
 */

/* eslint-disable @typescript-eslint/naming-convention -- git's environment variables */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { HoldingsFile, LeaseStore, type LeaseRepository, type LeaseStorePorts } from '../leaseStore';
import type { GitResult } from '../branches';
import {
    claimAtReleaseStart, claimReleaseLease, lineOfVersion, parseReleaseLeaseResource, reconcileReleaseLeases, releaseLeaseOf,
    releaseLeaseResource, releaseReleaseLease, type ReleaseLeasePorts, type ReleaseTodoState,
} from '../releaseLease';
import { configureResourceLog, resourceLog } from '../resourceLog';
import { todoLeaseNeeds } from '../../utils/leasePolicy';
import type { LeaseHolder } from '../../utils/leaseTable';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-release-lease-')));
after(() => { configureResourceLog(undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });
configureResourceLog(path.join(SANDBOX, 'resource-log.jsonl'));
const ROOT = path.join(SANDBOX, 'root');
const REMOTES = path.join(SANDBOX, 'remotes');
const ENV = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@e', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@e',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
};
const sh = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8' }).trim();

function clone(name: string, dir: string): void {
    const remote = path.join(REMOTES, `${name}.git`);
    fs.mkdirSync(remote, { recursive: true });
    sh(remote, 'init', '-q', '--bare', '-b', 'main');
    fs.mkdirSync(dir, { recursive: true });
    sh(dir, 'init', '-q', '-b', 'main');
    sh(dir, 'remote', 'add', 'origin', remote);
    fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`);
    sh(dir, 'add', 'README.md');
    sh(dir, 'commit', '-q', '-m', 'first');
    sh(dir, 'push', '-q', '-u', 'origin', 'main');
}
clone('root', ROOT);
clone('app', path.join(ROOT, 'app'));
clone('lib', path.join(ROOT, 'lib'));

const KEY = (name: string): string => `git://example.org/me/${name}`;
const REPOS: LeaseRepository[] = [
    { path: '.', url: KEY('root'), kind: 'code', cloned: true },
    { path: 'app', url: KEY('app'), kind: 'code', cloned: true },
    { path: 'lib', url: KEY('lib'), kind: 'code', cloned: true },
];

let clock = new Date('2026-12-11T09:00:00Z');
const minutes = (n: number): void => { clock = new Date(clock.getTime() + n * 60_000); };

function storePorts(machine: string): LeaseStorePorts {
    return {
        root: () => ROOT,
        repositories: () => REPOS,
        namedRepository: () => KEY('root'),
        git: (cwd, args) => new Promise<GitResult>((resolve) => {
            execFile('git', args, { cwd, env: ENV }, (error, stdout, stderr) => {
                resolve({ code: error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
            });
        }),
        stateDir: () => path.join(SANDBOX, `state-${machine}`),
        now: () => clock,
        machine: () => machine,
    };
}
function ports(machine: string, window = `w-${machine}`): ReleaseLeasePorts & { store: LeaseStore; holdings: HoldingsFile } {
    const store = new LeaseStore(storePorts(machine));
    return {
        store,
        namedRepository: () => KEY('root'),
        holderBase: () => ({ machine, window }),
        holdings: new HoldingsFile(path.join(SANDBOX, `state-${machine}`), window),
        now: () => clock,
    };
}
const mbp = ports('mbp');
const bomber = ports('bomber');
const owner = (releaseTodoId: string, lane: string, quest = 'q1'): { quest: string; releaseTodoId: string; lane: string } => ({ quest, releaseTodoId, lane });
const releaseEntries = (): string[] => (resourceLog()!.entries({ kind: 'release' })).filter((e) => (e.resources ?? []).some((r) => r.startsWith('named://release/'))).map((e) => `${e.resources![0]} ${e.detail ?? ''}`);

describe('the release lease', () => {
    test('RLEASE-1: a claim, and a second release of the line refused', async () => {
        assert.equal(releaseLeaseResource('tom_uam', '1.x'), 'named://release/tom_uam@1.x');
        assert.deepEqual(parseReleaseLeaseResource('named://release/tom_uam@1.x'), { product: 'tom_uam', line: '1.x' });
        assert.equal(parseReleaseLeaseResource('named://pub.dev/tom_core'), undefined);
        assert.deepEqual([lineOfVersion('1.2.0'), lineOfVersion('12.0.3-beta'), lineOfVersion('1.x')], ['1.x', '12.x', undefined]);

        const r = await claimReleaseLease(mbp, 'tom_uam', '1.x', owner('rel1', 'rel-tom_uam-1_2_0'));
        assert.ok(r.ok);
        assert.equal(r.repository, KEY('root'), 'in the table of the root\'s repository');
        assert.deepEqual(r.lease.holder, { machine: 'mbp', window: 'w-mbp', quest: 'q1', run: 'rel-tom_uam-1_2_0', item: null, todo: 'rel1', group: null, feature: null });
        assert.deepEqual(mbp.holdings.read().holders.map((h) => h.holder.todo), ['rel1'], 'renewed with the window\'s leases');

        const second = await claimReleaseLease(bomber, 'tom_uam', '1.x', owner('rel2', 'rel-tom_uam-1_3_0', 'q2'));
        assert.ok(!second.ok && second.code === 'held');
        assert.deepEqual(
            !second.ok && second.code === 'held' ? [second.holder.quest, second.holder.releaseTodo, second.holder.lane, second.holder.machine, second.holder.stale] : [],
            ['q1', 'rel1', 'rel-tom_uam-1_2_0', 'mbp', false]);
        assert.match(second.error, /held by the release todo rel1 in lane rel-tom_uam-1_2_0 of quest q1 on mbp/);

        assert.ok((await claimReleaseLease(mbp, 'tom_uam', '1.x', owner('rel1', 'rel-tom_uam-1_2_0'))).ok, 'the same release claiming again keeps its lease');
        assert.ok((await claimReleaseLease(bomber, 'tom_uam', '2.x', owner('rel3', 'rel-tom_uam-2_0_0'))).ok, 'another line is free');
        assert.ok((await claimReleaseLease(bomber, 'tom_sqm', '1.x', owner('rel4', 'rel-tom_sqm-1_0_0'))).ok, 'another product is free');
        const held = await releaseLeaseOf(bomber, 'tom_uam', '1.x');
        assert.equal(held?.holder.releaseTodo, 'rel1');

        for (const [p, product, line, o] of [[mbp, 'tom_uam', '1.x', owner('rel1', 'rel-tom_uam-1_2_0')], [bomber, 'tom_uam', '2.x', owner('rel3', 'rel-tom_uam-2_0_0')], [bomber, 'tom_sqm', '1.x', owner('rel4', 'rel-tom_sqm-1_0_0')]] as const) {
            assert.equal(await releaseReleaseLease(p, product, line, o, 'test'), true);
        }
        assert.equal(await releaseLeaseOf(mbp, 'tom_uam', '1.x'), undefined);
        assert.deepEqual(mbp.holdings.read().holders, [], 'no longer renewed');
    });

    test('RLEASE-2: the release start', async () => {
        assert.ok((await claimReleaseLease(mbp, 'tom_uam', '1.x', owner('rel5', 'rel-tom_uam-1_2_0'))).ok);
        let undone = 0;
        const emergency = await claimAtReleaseStart(bomber, { product: 'tom_uam', version: '1.1.1', kind: 'emergency', owner: owner('rel6', 'rel-tom_uam-1_1_1'), undo: async () => { undone++; } });
        assert.deepEqual(emergency, { ok: true, emergency: true }, 'an emergency claims nothing and starts beside it');
        const refused = await claimAtReleaseStart(bomber, { product: 'tom_uam', version: '1.3.0', kind: 'minor', owner: owner('rel7', 'rel-tom_uam-1_3_0'), undo: async () => { undone++; } });
        assert.ok(!refused.ok && refused.code === 'held' && refused.undone);
        assert.equal(undone, 1, 'the refused start was undone');
        const notVersion = await claimAtReleaseStart(bomber, { product: 'tom_uam', version: 'next', kind: 'minor', owner: owner('rel8', 'rel-x'), undo: async () => { undone++; } });
        assert.ok(!notVersion.ok && notVersion.code === 'failed');
        assert.equal(undone, 2);
        const started = await claimAtReleaseStart(bomber, { product: 'tom_uam', version: '2.0.0', kind: 'major', owner: owner('rel9', 'rel-tom_uam-2_0_0'), undo: async () => { undone++; } });
        assert.deepEqual([started.ok, started.ok && started.resource, undone], [true, 'named://release/tom_uam@2.x', 2]);
        await releaseReleaseLease(mbp, 'tom_uam', '1.x', owner('rel5', 'rel-tom_uam-1_2_0'));
        await releaseReleaseLease(bomber, 'tom_uam', '2.x', owner('rel9', 'rel-tom_uam-2_0_0'));
    });

    test('RLEASE-3: released when the release ends', async () => {
        const states: Record<string, ReleaseTodoState> = { relA: 'active', relB: 'active', relC: 'active', relD: 'active', relE: 'active' };
        const lines: Array<[string, string]> = [['relA', 'p_a'], ['relB', 'p_b'], ['relC', 'p_c'], ['relD', 'p_d'], ['relE', 'p_e']];
        for (const [id, product] of lines) { assert.ok((await claimReleaseLease(mbp, product, '1.x', owner(id, `rel-${product}-1_0_0`))).ok); }
        const other = ports('mbp', 'w-other');
        assert.ok((await claimReleaseLease(other, 'p_f', '1.x', owner('relF', 'rel-p_f-1_0_0'))).ok);

        assert.deepEqual(await reconcileReleaseLeases(mbp, (_q, id) => states[id] ?? 'gone'), [], 'every release active: nothing released');
        Object.assign(states, { relA: 'completed', relB: 'withdrawn', relC: 'reset', relD: 'gone' });
        const released = await reconcileReleaseLeases(mbp, (_q, id) => states[id] ?? 'gone');
        assert.deepEqual(released.map((r) => [r.owner.releaseTodoId, r.why]), [['relA', 'completed'], ['relB', 'withdrawn'], ['relC', 'reset'], ['relD', 'gone']]);
        for (const p of ['p_a', 'p_b', 'p_c', 'p_d']) { assert.equal(await releaseLeaseOf(mbp, p, '1.x'), undefined, p); }
        assert.equal((await releaseLeaseOf(mbp, 'p_e', '1.x'))?.holder.releaseTodo, 'relE', 'the active release keeps its lease');
        assert.equal((await releaseLeaseOf(mbp, 'p_f', '1.x'))?.holder.releaseTodo, 'relF', 'another window\'s is not touched');
        const log = releaseEntries();
        for (const why of ['completed', 'withdrawn', 'reset', 'gone']) { assert.ok(log.some((l) => l.includes(`its release ended (${why})`)), why); }
        assert.ok((await claimReleaseLease(bomber, 'p_a', '1.x', owner('relA2', 'rel-p_a-1_1_0', 'q2'))).ok, 'the line is free for the next release');
        await releaseReleaseLease(bomber, 'p_a', '1.x', owner('relA2', 'rel-p_a-1_1_0', 'q2'));
        await releaseReleaseLease(mbp, 'p_e', '1.x', owner('relE', 'rel-p_e-1_0_0'));
        await releaseReleaseLease(other, 'p_f', '1.x', owner('relF', 'rel-p_f-1_0_0'));
    });

    test('RLEASE-4: a stale lease refuses until freed', async () => {
        const first = await claimReleaseLease(mbp, 'tom_uam', '3.x', owner('relS', 'rel-tom_uam-3_0_0'));
        assert.ok(first.ok);
        minutes(31);
        const stale = await claimReleaseLease(bomber, 'tom_uam', '3.x', owner('relT', 'rel-tom_uam-3_1_0', 'q2'));
        assert.ok(!stale.ok && stale.code === 'held' && stale.holder.stale, 'stale, it still refuses');
        assert.match(stale.error, /stale: only you free it/);
        const freed = await bomber.store.free(KEY('root'), first.lease.id);
        assert.ok(freed.ok);
        assert.ok((await claimReleaseLease(bomber, 'tom_uam', '3.x', owner('relT', 'rel-tom_uam-3_1_0', 'q2'))).ok, 'freed: the next release claims it');
        await releaseReleaseLease(bomber, 'tom_uam', '3.x', owner('relT', 'rel-tom_uam-3_1_0', 'q2'));
    });

    test('RLEASE-5: a release\'s todos claim its product\'s projects\' repositories', async () => {
        // tom_uam's projects are in app; tom_sqm's in app (a project in both products) and lib; tom_x's in lib only.
        const products: Record<string, string[]> = { tom_uam: [KEY('app')], tom_sqm: [KEY('app'), KEY('lib')], tom_x: [KEY('lib')] };
        const needs = (product: string): string[] => todoLeaseNeeds({ packages: [] }, {
            packageResources: () => ({ unknown: true }), releaseRepositories: () => products[product], defaultResources: () => [KEY('root')],
        }).resources;
        assert.deepEqual(needs('tom_uam'), [KEY('app')], 'only its product\'s repositories, not the quest\'s defaults');
        const holder = (todo: string, run: string): LeaseHolder => ({ machine: 'mbp', window: 'w-mbp', quest: 'q1', run, item: `i-${todo}`, todo });
        const uam = await mbp.store.claim(needs('tom_uam'), holder('t1', 'rel-tom_uam-1_2_0'));
        assert.ok(uam.ok);
        const sqm = await bomber.store.claim(needs('tom_sqm'), holder('t2', 'rel-tom_sqm-1_0_0'));
        assert.ok(!sqm.ok && sqm.conflicts.some((c) => c.resource === KEY('app')), 'a project in two products: their releases\' todos wait for each other');
        assert.ok((await bomber.store.claim(needs('tom_x'), holder('t3', 'rel-tom_x-1_0_0'))).ok, 'a product elsewhere does not');
        await mbp.store.release(holder('t1', 'rel-tom_uam-1_2_0'), [KEY('app')]);
        await bomber.store.release(holder('t3', 'rel-tom_x-1_0_0'), [KEY('lib')]);
    });
});
