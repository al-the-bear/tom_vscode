/**
 * The lease store (collab_execution 06_cex4, services/leaseStore.ts) against local bare remotes: clones `app` and
 * `lib`, `ghost` not cloned here (a lease-only bare clone), an upstream repository; two stores stand for two
 * machines. A fake clock drives staleness and renewal.
 *
 *   LSTO-1 the first claim writes the ref: one parentless empty-tree commit holding the table; read back
 *   LSTO-2 compare-and-swap: two machines writing one table at once both land; an overlapping claim is refused naming
 *          the holder; the private local ref only, no branch touched
 *   LSTO-3 all or nothing in the fixed order: a conflict in the second repository gives the first back
 *   LSTO-4 renewal with a fake clock: renewed every interval, stale after 30 minutes without it (still holding),
 *          a lease freed by the user found lost and forgotten, two failed renewals reported
 *   LSTO-5 a repository not cloned here, through its lease-only bare clone
 *   LSTO-6 named resources in the chosen repository's table; not coordinated: upstream, unlisted
 *   LSTO-7 errors: an unreadable table is never written over, only reset by the user; a remote refusing the ref is remembered as not
 *          coordinated; a git error is answered with its text
 *   LSTO-8 the resource log (06_cex6): what the tests above did, entry by entry — claims, releases, a stale lease
 *          seen, a freed and a lost lease, missed renewals, git errors, the refusing remote
 */

/* eslint-disable @typescript-eslint/naming-convention -- git's environment variables */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { HoldingsFile, LeaseRenewer, LeaseStore, leaseKeyOfRemote, pushLostTheRace, type LeaseRepository, type LeaseStorePorts } from '../leaseStore';
import type { GitResult } from '../branches';
import { LEASE_REF, parseLeaseTable, type LeaseHolder } from '../../utils/leaseTable';
import { configureResourceLog, resourceLog } from '../resourceLog';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-leases-')));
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

function bare(name: string): string {
    const dir = path.join(REMOTES, `${name}.git`);
    fs.mkdirSync(dir, { recursive: true });
    sh(dir, 'init', '-q', '--bare', '-b', 'main');
    return dir;
}
function clone(name: string): void {
    const remote = bare(name);
    const dir = path.join(ROOT, name);
    fs.mkdirSync(dir, { recursive: true });
    sh(dir, 'init', '-q', '-b', 'main');
    sh(dir, 'remote', 'add', 'origin', remote);
    fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`);
    sh(dir, 'add', '-A');
    sh(dir, 'commit', '-q', '-m', 'first');
    sh(dir, 'push', '-q', '-u', 'origin', 'main');
}
fs.mkdirSync(ROOT, { recursive: true });
clone('app');
clone('lib');
bare('ghost');
const refusing = bare('strict');
clone('strict');
fs.writeFileSync(path.join(refusing, 'hooks', 'pre-receive'), '#!/bin/sh\nwhile read old new ref; do case "$ref" in refs/tom-leases/*) echo "custom refs are denied" >&2; exit 1;; esac; done\nexit 0\n', { mode: 0o755 });

const KEY = (name: string): string => `git://example.org/me/${name}`;
const REPOS: LeaseRepository[] = [
    { path: 'app', url: `${KEY('app')}.git`, kind: 'code', cloned: true },
    { path: 'lib', url: 'git@example.org:me/lib.git', kind: 'fork', cloned: true },
    { path: 'ghost', url: 'https://example.org/me/ghost', kind: 'binaries', cloned: false, fetchUrl: path.join(REMOTES, 'ghost.git') },
    { path: 'strict', url: KEY('strict'), kind: 'code', cloned: true },
    { path: 'up', url: KEY('up'), kind: 'upstream', cloned: true },
];

let clock = new Date('2026-12-10T12:00:00Z');
const minutes = (n: number): void => { clock = new Date(clock.getTime() + n * 60_000); };
const calls: Array<{ cwd: string; args: string[] }> = [];

function ports(machine: string, extra: Partial<LeaseStorePorts> = {}): LeaseStorePorts {
    return {
        root: () => ROOT,
        repositories: () => REPOS,
        namedRepository: () => KEY('app'),
        git: (cwd, args) => new Promise<GitResult>((resolve) => {
            calls.push({ cwd, args });
            execFile('git', args, { cwd, env: ENV }, (error, stdout, stderr) => {
                resolve({ code: error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
            });
        }),
        stateDir: () => path.join(SANDBOX, `state-${machine}`),
        now: () => clock,
        machine: () => machine,
        ...extra,
    };
}
const mbp = new LeaseStore(ports('mbp'));
const bomber = new LeaseStore(ports('bomber'));
const holder = (machine: string, item: string, extra: Partial<LeaseHolder> = {}): LeaseHolder => ({ machine, window: `w-${machine}`, quest: 'q1', run: 'r1', item, ...extra });
const remoteTable = (name: string): ReturnType<typeof parseLeaseTable> => parseLeaseTable(sh(path.join(REMOTES, `${name}.git`), 'log', '-1', '--format=%B', LEASE_REF));

describe('the lease store', () => {
    test('LSTO-1: the first claim writes the ref', async () => {
        assert.deepEqual(await mbp.read(KEY('app')), { ok: true, repository: KEY('app'), table: { format: 1, leases: [] } }, 'no ref yet: an empty table');
        const r = await mbp.claim([`${KEY('app')}#src/`], holder('mbp', 'i1'));
        assert.deepEqual([r.ok, r.claimed.map((c) => [c.repository, c.lease.resources])], [true, [[KEY('app'), [`${KEY('app')}#src/`]]]]);
        const appRemote = path.join(REMOTES, 'app.git');
        const sha = sh(appRemote, 'rev-parse', LEASE_REF);
        assert.equal(sh(appRemote, 'rev-list', '--parents', '-n', '1', sha), sha, 'parentless');
        assert.equal(sh(appRemote, 'rev-parse', `${sha}^{tree}`), '4b825dc642cb6eb9a060e54bf8d69288fbee4904', 'the empty tree');
        const table = remoteTable('app');
        assert.ok(table.ok);
        assert.deepEqual(table.ok && table.table.leases.map((l) => [l.holder.machine, l.holder.item, l.purpose]), [['mbp', 'i1', 'work']]);
        const read = await bomber.read(KEY('app'));
        assert.deepEqual([read.ok, read.ok && read.sha], [true, sha], 'another machine reads it');
        assert.equal(leaseKeyOfRemote('git@example.org:me/lib.git'), KEY('lib'));
        assert.equal(pushLostTheRace('!\tabc:refs/tom-leases/table\t[rejected] (stale info)'), true);
        assert.equal(pushLostTheRace('! [remote rejected] x -> refs/tom-leases/table (cannot lock ref \'refs/tom-leases/table\': is at a but expected b)'), true);
        assert.equal(pushLostTheRace('! [remote rejected] x -> refs/tom-leases/table (pre-receive hook declined)'), false);
    });

    test('LSTO-2: compare-and-swap between two machines', async () => {
        const [a, b] = await Promise.all([
            mbp.claim([`${KEY('app')}#docs/`], holder('mbp', 'i2')),
            bomber.claim([`${KEY('app')}#test/`], holder('bomber', 'i3')),
        ]);
        assert.deepEqual([a.ok, b.ok, a.claimed.length, b.claimed.length], [true, true, 1, 1], JSON.stringify([a, b]));
        assert.deepEqual([mbp.refusing(), bomber.refusing()], [[], []], 'a lost race is no refusal');
        const table = remoteTable('app');
        assert.deepEqual(table.ok && table.table.leases.map((l) => l.holder.item).sort(), ['i1', 'i2', 'i3'], 'both writes landed');
        const refused = await bomber.claim([`${KEY('app')}#src/main.dart`], holder('bomber', 'i4'));
        assert.equal(refused.ok, false);
        assert.deepEqual(refused.conflicts.map((c) => [c.resource, c.held, c.lease.holder.machine, c.lease.holder.item]), [[`${KEY('app')}#src/main.dart`, `${KEY('app')}#src/`, 'mbp', 'i1']]);
        const app = path.join(ROOT, 'app');
        assert.equal(sh(app, 'status', '--porcelain'), '');
        assert.equal(sh(app, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
        assert.ok(sh(app, 'for-each-ref', '--format=%(refname)').split('\n').includes('refs/tom-leases-local/table'));
        assert.equal(fs.existsSync(path.join(app, '.git', 'FETCH_HEAD')) && fs.readFileSync(path.join(app, '.git', 'FETCH_HEAD'), 'utf8').includes('tom-leases'), false, 'no FETCH_HEAD written');
    });

    test('LSTO-3: all or nothing, in the fixed order', async () => {
        await bomber.claim([`${KEY('lib')}#core/`], holder('bomber', 'i5'));
        calls.length = 0;
        const r = await mbp.claim([`${KEY('lib')}#core/x.dart`, `${KEY('app')}#tools/`], holder('mbp', 'i6'));
        assert.equal(r.ok, false);
        assert.deepEqual(r.claimed, []);
        assert.deepEqual(r.conflicts.map((c) => c.lease.holder.item), ['i5']);
        const pushes = calls.filter((c) => c.args.includes('push')).map((c) => path.basename(c.cwd));
        assert.deepEqual(pushes, ['app', 'app'], 'app (the first key) taken, then given back; lib never written');
        const table = remoteTable('app');
        assert.equal(table.ok && table.table.leases.some((l) => l.holder.item === 'i6'), false, 'nothing held while waiting');
    });

    test('LSTO-4: renewal and staleness with a fake clock', async () => {
        const h = holder('mbp', 'i7');
        const holdings = new HoldingsFile(path.join(SANDBOX, 'state-mbp'), 'w-mbp');
        const claim = await mbp.claim([`${KEY('lib')}#docs/`], h);
        assert.ok(claim.ok);
        holdings.add(h, claim.claimed.map((c) => c.repository));
        const lost: string[] = [];
        const failed: Array<[string, number]> = [];
        const renewer = new LeaseRenewer(mbp, holdings, { lost: (x, repo) => lost.push(`${x.item}@${repo}`), failed: (repo, n) => failed.push([repo, n]) });
        minutes(15);
        assert.deepEqual((await renewer.renewAll()).renewed, [KEY('lib')]);
        const lease = (): { renewedAt: string } | undefined => { const t = remoteTable('lib'); return t.ok ? t.table.leases.find((l) => l.holder.item === 'i7') : undefined; };
        assert.equal(lease()?.renewedAt, clock.toISOString());
        // Not renewed for 31 minutes: stale, and it still holds.
        minutes(31);
        const check = await bomber.check([`${KEY('lib')}#docs/a.md`], holder('bomber', 'i8'));
        assert.deepEqual(check.conflicts.map((c) => [c.lease.holder.item, c.stale]), [['i7', true]]);
        assert.equal((await bomber.claim([`${KEY('lib')}#docs/a.md`], holder('bomber', 'i8'))).ok, false);
        // The user frees it; the renewal finds it gone.
        const id = remoteTable('lib');
        const leaseId = id.ok ? id.table.leases.find((l) => l.holder.item === 'i7')!.id : '';
        assert.equal((await bomber.free(KEY('lib'), leaseId)).ok, true);
        const after = await renewer.renewAll();
        assert.deepEqual([after.lost.map((l) => l.holder.item), lost], [['i7'], [`i7@${KEY('lib')}`]]);
        assert.deepEqual(holdings.read().holders, [], 'forgotten');
        // Two failed renewals in a row are reported.
        holdings.add(holder('mbp', 'i9'), [KEY('nowhere')]);
        await renewer.renewAll();
        assert.deepEqual(failed, []);
        await renewer.renewAll();
        assert.deepEqual(failed, [[KEY('nowhere'), 2]]);
    });

    test('LSTO-5: a repository not cloned here', async () => {
        const r = await mbp.claim([`git://example.org/me/ghost#bin/`], holder('mbp', 'i10'));
        assert.deepEqual([r.ok, r.claimed.map((c) => c.repository)], [true, [KEY('ghost')]], JSON.stringify(r));
        assert.ok(fs.existsSync(path.join(SANDBOX, 'state-mbp', 'clones', 'example.org_me_ghost.git', 'HEAD')), 'a lease-only bare clone');
        const table = remoteTable('ghost');
        assert.deepEqual(table.ok && table.table.leases.map((l) => l.resources), [[`${KEY('ghost')}#bin/`]]);
        assert.equal(fs.existsSync(path.join(ROOT, 'ghost')), false, 'no clone in the workspace');
    });

    test('LSTO-6: named resources; not coordinated', async () => {
        const r = await mbp.claim(['named://release/app@1.x'], holder('mbp', 'i11'));
        assert.deepEqual([r.ok, r.claimed.map((c) => c.repository)], [true, [KEY('app')]]);
        const other = await bomber.claim(['named://release/app@1.x'], holder('bomber', 'i12'));
        assert.deepEqual([other.ok, other.conflicts.map((c) => c.held)], [false, ['named://release/app@1.x']]);
        assert.equal((await bomber.claim(['named://release/app@2.x'], holder('bomber', 'i12'))).ok, true, 'another line');
        const out = await mbp.claim([`${KEY('up')}#src/`, 'git://example.org/me/unlisted#a/'], holder('mbp', 'i13'));
        assert.deepEqual([out.ok, out.claimed, out.notCoordinated.map((n) => n.resource)], [true, [], ['git://example.org/me/unlisted#a/', `${KEY('up')}#src/`]], 'in the claim order');
        assert.match(out.notCoordinated[0].reason, /no repository of repos\.yaml/);
        assert.match(out.notCoordinated[1].reason, /kind upstream/);
        const unnamed = new LeaseStore(ports('mbp', { namedRepository: () => undefined }));
        assert.match((await unnamed.claim(['named://pub.dev/tom_core'], holder('mbp', 'i14'))).notCoordinated[0].reason, /no repository is chosen/);
    });

    test('LSTO-7: errors', async () => {
        // An unreadable table is never written over.
        const lib = path.join(ROOT, 'lib');
        const bad = sh(lib, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit-tree', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', '-m', '{"format": 9, "leases": []}');
        sh(lib, 'push', '-q', '--force', 'origin', `${bad}:${LEASE_REF}`);
        const r = await mbp.claim([`${KEY('lib')}#x/`], holder('mbp', 'i15'));
        assert.deepEqual([r.ok, r.failures.map((f) => f.code)], [false, ['unreadable']]);
        assert.match(r.failures[0].error, /unknown format 9.*no claim writes over it/);
        assert.equal(sh(path.join(REMOTES, 'lib.git'), 'rev-parse', LEASE_REF), bad, 'left as it was');
        // The user resets it (RESOURCE LEASES): an empty table, claims go on; a readable table is left alone.
        assert.deepEqual(await mbp.reset(KEY('lib')), { ok: true, reset: true });
        assert.deepEqual(remoteTable('lib'), { ok: true, table: { format: 1, leases: [] } });
        assert.deepEqual(await mbp.reset(KEY('lib')), { ok: true, reset: false });
        assert.equal((await mbp.claim([`${KEY('lib')}#x/`], holder('mbp', 'i15'))).ok, true);
        // A remote refusing the ref: not coordinated, remembered.
        const s = await mbp.claim([`${KEY('strict')}#a/`], holder('mbp', 'i16'));
        assert.deepEqual([s.ok, s.notCoordinated.map((n) => n.resource)], [true, [`${KEY('strict')}#a/`]]);
        assert.match(s.notCoordinated[0].reason, /refuses refs\/tom-leases\/table/);
        assert.deepEqual(mbp.refusing(), [KEY('strict')]);
        assert.match((await mbp.read(KEY('strict'))).ok ? '' : (await mbp.read(KEY('strict')) as { error: string }).error, /refuses the lease ref/);
        // A git error is answered with its text.
        const broken = new LeaseStore(ports('mbp', { repositories: () => [{ path: 'gone', url: KEY('gone'), kind: 'code', cloned: true }] }));
        const g = await broken.read(KEY('gone'));
        assert.equal(g.ok, false);
        assert.equal(!g.ok && g.code, 'gitError');
        assert.ok(!g.ok && g.error.length > 20, !g.ok ? g.error : '');
    });

    test('LSTO-8: the resource log', () => {
        const entries = resourceLog()!.entries();
        const kinds = new Set(entries.map((e) => e.kind));
        for (const kind of ['claim', 'release', 'stale-seen', 'freed', 'lost', 'missed-renewal', 'git-error', 'refusing-remote', 'reset'] as const) {
            assert.ok(kinds.has(kind), `${kind} in ${[...kinds].join(', ')}`);
        }
        const claim = entries.find((e) => e.kind === 'claim' && e.item === 'i1')!;
        assert.deepEqual([claim.repository, claim.resources, claim.holder, claim.machine, claim.detail], [KEY('app'), [`${KEY('app')}#src/`], 'q1/r1', 'mbp', 'work']);
        assert.match(entries.find((e) => e.kind === 'freed')!.detail ?? '', /freed by the user/);
        assert.equal(entries.find((e) => e.kind === 'stale-seen')!.holder, 'q1/r1');
        assert.deepEqual(entries.filter((e) => e.kind === 'refusing-remote').map((e) => e.repository), [KEY('strict')]);
        assert.ok(entries.some((e) => e.kind === 'git-error' && /unreadable: .*unknown format 9/.test(e.detail ?? '')));
    });
});
