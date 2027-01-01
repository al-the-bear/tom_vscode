/**
 * The version check of blocked todos (verblock1, src/utils/todoBlockingCascade.ts): `blocked_until` conditions looked
 * at again without a blocker crossing, with a fake version fetcher.
 *
 *   VB-1 the rule (pure): a todo blocked only by `blocked_until` is released when the version is met and the met
 *        condition leaves the list; one still short stays; unknown changes nothing; `blocked_by` open with a met
 *        version stays blocked (the met condition removed); open decisions lead to decision-needed; a todo not
 *        blocked loses a met condition; a done todo is left alone
 *   VB-2 a round over the files: released with the notes line `unblocked: tom_x 1.122.0 ≥ 1.121.0`, the condition
 *        removed; one fetch per package per round; a second round in the cache fetches nothing, Check now (`fresh`)
 *        fetches again; only the quests named
 *   VB-3 a package not on pub.dev (or pub.dev down) answers unknown with its reason and releases nothing
 *   VB-4 the text the views show: the version, ✓ / ✗, the reason, the check time
 *   VB-5 the walk's release (`todosToUnblock`) judges `blocked_until` by the verdict it is given; unknown holds
 *   VB-6 the block state: a met condition does not hold (releasable), an open one names its version
 */

/* eslint-disable @typescript-eslint/naming-convention -- `blocked_by` / `blocked_until` are the todo schema's YAML keys */
import { describe, test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_270101_verblock1_cascade-')));
installVscodeStub({ workspaceFolders: [tmpRoot] });

import { createTodoFromJson, findTodoById } from '../../managers/questTodoManager.js';
import {
    fetchVersions, runVersionCheck, setVersionFetcherForTest, versionBlockStatuses, versionBlockText, versionReleases,
    type DependentTodo, type StatusLookup, type VersionFetchResult,
} from '../todoBlockingCascade.js';
import { todosToUnblock } from '../queueStep3Utils.js';
import { todoBlockState } from '../todoBlockState.js';

const QUESTS_ROOT = path.join(tmpRoot, '_ai', 'quests');
for (const q of ['va', 'vb']) { fs.mkdirSync(path.join(QUESTS_ROOT, q), { recursive: true }); }
after(() => { setVersionFetcherForTest(undefined); fs.rmSync(tmpRoot, { recursive: true, force: true }); });

const QUESTS = new Set(['va', 'vb']);
const todo = (id: string, status: string, blockedUntil: string[], extra: Partial<DependentTodo> = {}): DependentTodo =>
    ({ quest: 'va', id, status, blockedBy: [], blockedUntil, openDecisions: false, ...extra });
const statuses = (table: Record<string, string>): StatusLookup => (quest, id) => table[`${quest}/${id}`];
const versions = (table: Record<string, string>) => (pkg: string) => table[pkg];

/** A fake pub.dev: the versions given, every fetch counted. */
function fakePub(table: Record<string, VersionFetchResult>): { asked: string[] } {
    const asked: string[] = [];
    setVersionFetcherForTest(async (pkg) => { asked.push(pkg); return table[pkg]; });
    return { asked };
}

describe('the version check rule', () => {
    test('VB-1: released, short, unknown, blocked_by open, decisions, not blocked, done', () => {
        const r = versionReleases([
            todo('only_until', 'blocked', ['tom_x >= 1.121.0']),
            todo('short', 'blocked', ['tom_x >= 1.130.0']),
            todo('unknown', 'blocked', ['tom_gone >= 1.0.0']),
            todo('by_open', 'blocked', ['tom_x >= 1.121.0'], { blockedBy: ['open_one'] }),
            todo('decides', 'blocked', ['tom_x >= 1.121.0'], { openDecisions: true }),
            todo('two', 'blocked', ['tom_x >= 1.121.0', 'tom_y > 2.0.0']),
            todo('not_blocked', 'not-started', ['tom_x >= 1.0.0']),
            todo('done', 'completed', ['tom_x >= 1.0.0']),
        ], statuses({ 'va/open_one': 'in-progress' }), versions({ tom_x: '1.122.0', tom_y: '2.0.0' }), QUESTS);
        assert.deepEqual(r.map((c) => [c.id, c.from, c.to, c.met, c.note]), [
            ['only_until', 'blocked', 'not-started', ['tom_x >= 1.121.0'], 'unblocked: tom_x 1.122.0 ≥ 1.121.0'],
            ['by_open', 'blocked', 'blocked', ['tom_x >= 1.121.0'], 'blocked_until met: tom_x 1.122.0 ≥ 1.121.0'],
            ['decides', 'blocked', 'decision-needed', ['tom_x >= 1.121.0'], 'unblocked: tom_x 1.122.0 ≥ 1.121.0'],
            ['two', 'blocked', 'blocked', ['tom_x >= 1.121.0'], 'blocked_until met: tom_x 1.122.0 ≥ 1.121.0'],
            ['not_blocked', 'not-started', 'not-started', ['tom_x >= 1.0.0'], 'blocked_until met: tom_x 1.122.0 ≥ 1.0.0'],
        ], 'short and unknown change nothing; `two` waits for tom_y > 2.0.0; a done todo is left alone');
    });
});

describe('a round over the todo files', () => {
    beforeEach(() => { for (const q of ['va', 'vb']) { for (const f of fs.readdirSync(path.join(QUESTS_ROOT, q))) { fs.rmSync(path.join(QUESTS_ROOT, q, f)); } } });

    test('VB-2: released and cleaned, one fetch per package, the cache, Check now, only the quests named', async () => {
        const pub = fakePub({ tom_x: '1.122.0' });
        createTodoFromJson('va', { id: 'wst1a', description: 'w', status: 'blocked', blocked_until: ['tom_x >= 1.121.0'] });
        createTodoFromJson('va', { id: 'wst1b', description: 'w', status: 'blocked', blocked_until: ['tom_x >= 1.121.0'], blocked_by: ['wst1a'] });
        createTodoFromJson('vb', { id: 'other', description: 'o', status: 'blocked', blocked_until: ['tom_x >= 1.0.0'] });

        const r = await runVersionCheck(QUESTS_ROOT, ['va'], { today: '2027-01-01' });
        assert.deepEqual(pub.asked, ['tom_x'], 'one fetch for the two todos naming tom_x');
        assert.deepEqual(r.released.map((c) => c.id), ['wst1a']);
        assert.deepEqual(r.cleaned.map((c) => c.id), ['wst1b'], 'waits for wst1a still: only its met condition goes');
        const a = findTodoById('va', 'wst1a')!;
        assert.equal(a.status, 'not-started');
        assert.equal(a.blockedUntil, undefined, 'the met condition left the list');
        assert.match(String(a.notes), /2027-01-01: unblocked: tom_x 1\.122\.0 ≥ 1\.121\.0\./);
        const b = findTodoById('va', 'wst1b')!;
        assert.equal(b.status, 'blocked');
        assert.equal(b.blockedUntil, undefined);
        assert.deepEqual(b.blockedBy, ['wst1a']);
        assert.equal(findTodoById('vb', 'other')!.status, 'blocked', 'vb was not named');

        createTodoFromJson('vb', { id: 'again', description: 'a', status: 'blocked', blocked_until: ['tom_x >= 1.0.0'] });
        await runVersionCheck(QUESTS_ROOT, ['vb']);
        assert.deepEqual(pub.asked, ['tom_x'], 'checked in the last ten minutes: no second fetch');
        assert.equal(findTodoById('vb', 'again')!.status, 'not-started');
        await runVersionCheck(QUESTS_ROOT, ['va', 'vb'], { fresh: true });
        assert.deepEqual(pub.asked, ['tom_x'], 'nothing left that names a condition: nothing fetched');
        createTodoFromJson('va', { id: 'later', description: 'l', status: 'blocked', blocked_until: ['tom_x >= 1.200.0'] });
        await runVersionCheck(QUESTS_ROOT, ['va'], { fresh: true });
        assert.deepEqual(pub.asked, ['tom_x', 'tom_x'], 'Check now fetches again, bypassing the cache');
        assert.equal(findTodoById('va', 'later')!.status, 'blocked', 'still short');
    });

    test('VB-3: not on pub.dev, pub.dev down', async () => {
        fakePub({ npm_pkg: { reason: 'not on pub.dev' }, tom_down: undefined });
        createTodoFromJson('va', { id: 'npm', description: 'n', status: 'blocked', blocked_until: ['npm_pkg >= 1.0.0'] });
        createTodoFromJson('va', { id: 'down', description: 'd', status: 'blocked', blocked_until: ['tom_down >= 1.0.0'] });
        const r = await runVersionCheck(QUESTS_ROOT, ['va']);
        assert.deepEqual([r.released, r.cleaned], [[], []]);
        assert.equal(findTodoById('va', 'npm')!.status, 'blocked');
        assert.deepEqual(findTodoById('va', 'npm')!.blockedUntil, ['npm_pkg >= 1.0.0']);
        const [npm, down] = versionBlockStatuses(['npm_pkg >= 1.0.0', 'tom_down >= 1.0.0']);
        assert.deepEqual([npm.verdict, npm.reason, down.verdict, down.reason], ['unknown', 'not on pub.dev', 'unknown', 'pub.dev not reachable']);
    });
});

describe('what the views show', () => {
    test('VB-4: version, mark, reason, check time', async () => {
        fakePub({ tom_x: '1.120.3', tom_ok: '2.0.0', tom_no: { reason: 'not on pub.dev' } });
        const now = new Date();
        const [never] = versionBlockStatuses(['tom_never >= 1.0.0']);
        assert.equal(versionBlockText(never, now), 'blocked until tom_never ≥ 1.0.0 — not checked yet');
        await fetchVersions(['tom_x', 'tom_ok', 'tom_no']);
        const [s1, s2, s3] = versionBlockStatuses(['tom_x >= 1.121.0', 'tom_ok > 1.0.0', 'tom_no >= 1.0.0']);
        assert.match(versionBlockText(s1, now), /^blocked until tom_x ≥ 1\.121\.0 — now 1\.120\.3 ✗ \(checked \d\d:\d\d\)$/);
        assert.match(versionBlockText(s2, now), /^blocked until tom_ok > 1\.0\.0 — now 2\.0\.0 ✓ \(checked \d\d:\d\d\)$/);
        assert.match(versionBlockText(s3, now), /^blocked until tom_no ≥ 1\.0\.0 — not on pub\.dev \(checked \d\d:\d\d\)$/);
        const tomorrow = new Date(now.getTime() + 86_400_000);
        assert.match(versionBlockText(s1, tomorrow), /\(checked \d{4}-\d\d-\d\d \d\d:\d\d\)$/, 'another day: with the date');
    });
});

describe('the walk and the block state', () => {
    test('VB-5: todosToUnblock', () => {
        const todos = [
            { id: 'w1', status: 'blocked', blockedUntil: ['tom_x >= 1.121.0'] },
            { id: 'w2', status: 'blocked', blockedUntil: ['tom_y >= 1.0.0'] },
            { id: 'w3', status: 'blocked', blockedBy: ['w9'], blockedUntil: ['tom_x >= 1.121.0'] },
            { id: 'w9', status: 'completed' },
        ];
        const lookup = (ref: string) => todos.find((t) => t.id === ref);
        const verdict = (c: string) => (c.startsWith('tom_x') ? 'met' as const : 'unknown' as const);
        assert.deepEqual(todosToUnblock('w*', todos, lookup, verdict), [
            { id: 'w1', blockers: [], conditions: ['tom_x >= 1.121.0'] },
            { id: 'w3', blockers: ['w9'], conditions: ['tom_x >= 1.121.0'] },
        ], 'w2 holds: its version is not known');
        assert.deepEqual(todosToUnblock('w*', todos, lookup), [], 'without verdicts every condition holds');
    });

    test('VB-6: todoBlockState with the versions known', () => {
        const untilStatus = (c: string) => (c.startsWith('tom_x')
            ? { verdict: 'met' as const, text: 'blocked until tom_x ≥ 1.121.0 — now 1.122.0 ✓ (checked 12:40)' }
            : { verdict: 'open' as const, text: 'blocked until tom_y ≥ 3.0.0 — now 2.0.0 ✗ (checked 12:40)' });
        const met = todoBlockState({ id: 'a', status: 'blocked', blocked_until: ['tom_x >= 1.121.0'] }, 'va', () => undefined, QUESTS, untilStatus);
        assert.deepEqual([met.blocked, met.releasable], [false, true]);
        const open = todoBlockState({ id: 'b', status: 'blocked', blocked_until: ['tom_x >= 1.121.0', 'tom_y >= 3.0.0'] }, 'va', () => undefined, QUESTS, untilStatus);
        assert.deepEqual([open.blocked, open.releasable, open.until, open.reason], [true, false, ['tom_y >= 3.0.0'], 'is blocked until tom_y ≥ 3.0.0 — now 2.0.0 ✗ (checked 12:40)']);
        const without = todoBlockState({ id: 'a', status: 'blocked', blocked_until: ['tom_x >= 1.121.0'] }, 'va', () => undefined, QUESTS);
        assert.deepEqual([without.blocked, without.releasable, without.reason], [true, false, 'is blocked until tom_x >= 1.121.0'], 'without the versions every condition holds');
    });
});
