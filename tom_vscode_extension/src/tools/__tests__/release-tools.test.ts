/**
 * The remaining release tools (release_cycles 10_rcy12; tools/release-tools.ts, services/releaseStart.ts,
 * handlers/releaseStart-handler.ts).
 *
 *   RTL-1 the version proposal per kind and the base
 *   RTL-2 tomAi_startRelease's steps in order: the folder, the release todo with its title, the lane, the release's agent
 *         group supervised by the lane (relgroups1), tom_specs with its variables (`release-version` the version x.y.z,
 *         not the release reference), the PRM in work, the lease, the change
 *         set handed over, the selection; a planned folder completed
 *   RTL-3 the undo after a failing step (the lease held, the change set refused, the lane refused), the agent group
 *         taken down with it
 *   RTL-4 every refusal, checked before anything is written
 *   RTL-5 the ask: an agent's start outside the planning lane, an agent's emergency or major; yours never asks; the
 *         one ask names the release's agent group (no ask per group)
 *   RTL-6 tomAi_listReleases (filters), tomAi_listIncomingRequests (product and direction), tomAi_checkDependencies
 *         (the command's arguments, its result kept), each registered and documented
 *   RTL-7 the view entry points: the command's arguments and its dialog, the RELEASES menus, the DEPENDENCIES button,
 *         the explorer's buttons
 */

/* eslint-disable @typescript-eslint/naming-convention -- the process's chat variable names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub();

import { withTiming } from './_timing.js';
import { argOf, argsOf, releaseFixture } from './_releaseFixture.js';
import { proposeBase, proposeVersion, startRelease, type ReleaseStartPorts, type StartRelease } from '../../services/releaseStart.js';
import {
    CHECK_DEPENDENCIES_TOOL, LIST_INCOMING_REQUESTS_TOOL, LIST_RELEASES_TOOL, START_RELEASE_TOOL, checkDependenciesImpl, listIncomingRequestsImpl, listReleasesImpl, startReleaseImpl,
} from '../release-tools.js';
import { ReleaseStartCommand, releaseOfArg, startArgsOf } from '../../handlers/releaseStart-handler.js';
import { toolCallOf } from '../../handlers/releaseExplorer-handler.js';
import { AVAILABLE_LLM_TOOLS } from '../../utils/constants.js';
import { CATEGORY_MAP } from '../../utils/toolCategories.js';
import { linesScenario } from '../../utils/__tests__/_releaseLinesFixture.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const read = (...p: string[]): string => fs.readFileSync(path.join(EXT, ...p), 'utf8');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const RELEASED: StartRelease[] = [
    { version: '1.0.0', status: 'released', kind: 'initial', line: '1.x', onlyPrm: false },
    { version: '1.1.0', status: 'released', kind: 'minor', line: '1.x', base: '1.0.0', onlyPrm: false },
    { version: '1.1.1', status: 'released', kind: 'patch', line: '1.1.x', base: '1.1.0', onlyPrm: false },
];

/** Fake ports recording every step; `fail` names a step that refuses. */
function fakePorts(o: { releases?: StartRelease[]; fail?: string; todo?: string; lane?: boolean; held?: boolean; changeSet?: { id: string; release: string; started: boolean }; folder?: boolean; answer?: boolean } = {}): { ports: ReleaseStartPorts; log: string[]; asks: string[] } {
    const log: string[] = [];
    const asks: string[] = [];
    const step = (name: string): { ok: true } | { ok: false; code: string; error: string } => (o.fail === name ? { ok: false, code: `${name}Failed`, error: `${name} failed` } : { ok: true });
    const ports: ReleaseStartPorts = {
        product: (ref) => (ref.startsWith('app') ? { ok: true, product: { quest: 'q', product: 'app', name: 'The App', folder: '/r/products/app' } } : { ok: false, code: 'unknownProduct', error: `no ${ref}` }),
        exists: () => o.folder !== false,
        releases: () => o.releases ?? RELEASED,
        releaseTodoOf: () => o.todo,
        laneExists: () => o.lane === true,
        leaseHolder: async () => (o.held ? { quest: 'q', lane: 'rel-app-1_2_0' } : undefined),
        changeSet: () => o.changeSet,
        ask: async (q) => { asks.push(q); return o.answer !== false; },
        createFolder: async (_p, i) => { log.push(`folder ${i.version} ${i.kind} ${i.line} ${i.base ?? '-'}`); return step('folder'); },
        holdPlannedPrm: (_p, v) => { log.push(`hold ${v}`); return { restore: () => log.push(`restore ${v}`), abandon: () => log.push(`abandon ${v}`) }; },
        removeFolder: (_p, v) => { log.push(`removeFolder ${v}`); },
        createReleaseTodo: (release, title) => { log.push(`todo ${release} "${title}"`); const s = step('todo'); return s.ok ? { ok: true, id: 'rel1' } : s; },
        deleteReleaseTodo: (_q, id) => { log.push(`deleteTodo ${id}`); },
        createLane: async (_q, run) => { log.push(`lane ${run}`); return step('lane'); },
        deleteLane: (_q, run) => { log.push(`deleteLane ${run}`); },
        setUpAgentGroup: (release, quest, lane) => { log.push(`group ${release} ${quest} ${lane}`); },
        takeDownAgentGroups: (release) => { log.push(`takeDownGroups ${release}`); },
        startProcess: (_q, id, run, vars) => { log.push(`process ${id} ${run} ${JSON.stringify(vars)}`); return step('process'); },
        markInWork: async (_p, v) => { log.push(`inWork ${v}`); return step('inWork'); },
        claimLease: async (product, version, kind) => { log.push(`lease ${product}@${version} ${kind}`); const s = step('lease'); return s.ok ? { ok: true, ...(kind === 'emergency' ? {} : { resource: `named://release/${product}@${version.split('.')[0]}.x` }) } : s; },
        releaseLease: async (product, line) => { log.push(`releaseLease ${product}@${line}`); },
        retargetChangeSet: (_q, id, release) => { log.push(`retarget ${id} ${release}`); },
        materialise: async (release) => { log.push(`materialise ${release}`); const s = step('materialise'); return s.ok ? { ok: true, items: 2 } : s; },
        select: async (product, release) => { log.push(`select ${product} ${release}`); },
    };
    return { ports, log, asks };
}

const USER = { actor: 'user' as const };

describe('the remaining release tools (10_rcy12)', () => {
    test('RTL-1: the version proposal and the base', () => {
        const released = RELEASED.map((r) => r.version);
        assert.equal(proposeVersion('initial', []), '1.0.0');
        assert.equal(proposeVersion('patch', released), '1.1.2');
        assert.equal(proposeVersion('emergency', released), '1.1.2', 'a patch on the production line');
        assert.equal(proposeVersion('minor', released), '1.2.0');
        assert.equal(proposeVersion('major', released), '2.0.0');
        assert.equal(proposeVersion('minor', []), undefined, 'nothing released');
        assert.equal(proposeBase(RELEASED, '1.2.0', '1.x'), '1.1.0', 'the newest released of the line');
        assert.equal(proposeBase(RELEASED, '2.0.0', '2.x'), '1.1.1', 'a new line: the newest released below it');
    });

    test('RTL-2: the steps of a start', async () => {
        const f = fakePorts({ changeSet: { id: 'cs1', release: 'app@1.2.0', started: false } });
        const r: Json = await startRelease(f.ports, { product: 'app@q', kind: 'minor', fromView: true }, USER);
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(f.log, [
            'folder 1.2.0 minor 1.x 1.1.0',
            'todo app@1.2.0 "The App 1.2.0 (minor)"',
            'lane rel-app-1_2_0',
            'group app@1.2.0 q rel-app-1_2_0',
            `process rel1 rel-app-1_2_0 ${JSON.stringify({ 'release-version': '1.2.0', 'release-folder': '/r/products/app/releases/1.2.0', 'release-kind': 'minor', 'release-line': '1.x', 'process-subject': 'app 1.2.0 (minor)' })}`,
            'inWork 1.2.0',
            'lease app@1.2.0 minor',
            'materialise app@1.2.0',
            'select app@q app@1.2.0',
        ]);
        // The process's run variable is the version alone (x.y.z): tom_specs builds `<product>@${release-version}` and
        // `release/${release-version}` from it, the lease tools take its line, the prompt queue its `${release-version}`.
        const processLine = f.log.find((l) => l.startsWith('process '))!;
        const vars = JSON.parse(processLine.slice(processLine.indexOf('{'))) as Record<string, string>;
        assert.match(vars['release-version'], /^\d+\.\d+\.\d+$/, 'release-version is x.y.z, not the release reference');
        assert.deepEqual([r.release, r.releaseTodo, r.lane, r.line, r.base, r.lease, r.changeSet, r.selected], ['app@1.2.0', 'rel1', 'rel-app-1_2_0', '1.x', '1.1.0', 'named://release/app@1.x', { group: 'cs1', items: 2 }, true]);
        assert.equal(f.asks.length, 0, 'yours: no ask');
        // A change set planned for another version is retargeted first; a start not from a view selects nothing.
        const g = fakePorts({ changeSet: { id: 'cs9', release: 'app@1.3.0', started: false } });
        const r2: Json = await startRelease(g.ports, { product: 'app', kind: 'minor', version: '1.2.0', changeSet: 'cs9' }, USER);
        assert.deepEqual(g.log.slice(-2), ['retarget cs9 app@1.2.0', 'materialise app@1.2.0']);
        assert.equal(r2.selected, false);
        // A planned folder holding only its PRM: completed, its kind and base the planned ones.
        const planned = fakePorts({ releases: [...RELEASED, { version: '1.2.0', status: 'planned', kind: 'minor', line: '1.x', base: '1.1.0', onlyPrm: true }] });
        const r3: Json = await startRelease(planned.ports, { product: 'app', version: '1.2.0' }, USER);
        assert.equal(r3.ok, true, JSON.stringify(r3));
        assert.deepEqual(planned.log.slice(0, 3), ['hold 1.2.0', 'folder 1.2.0 minor 1.x 1.1.0', 'restore 1.2.0']);
        // The initial development: no base, 1.0.0, line 1.x; an emergency claims no lease.
        const init = fakePorts({ releases: [] });
        const r4: Json = await startRelease(init.ports, { product: 'app', kind: 'initial' }, USER);
        assert.deepEqual([r4.release, r4.base, init.log[0]], ['app@1.0.0', undefined, 'folder 1.0.0 initial 1.x -']);
        const em = fakePorts();
        const r5: Json = await startRelease(em.ports, { product: 'app', kind: 'emergency' }, USER);
        assert.deepEqual([r5.release, r5.line, r5.lease], ['app@1.1.2', '1.1.x', undefined], 'a patch on the production line, no lease');
    });

    test('RTL-3: the undo after a failing step', async () => {
        const held = fakePorts({ fail: 'lease' });
        const r: Json = await startRelease(held.ports, { product: 'app', kind: 'minor' }, USER);
        assert.deepEqual([r.ok, r.code, r.undone], [false, 'leaseFailed', true]);
        assert.deepEqual(held.log.slice(-4), ['takeDownGroups app@1.2.0', 'deleteLane rel-app-1_2_0', 'deleteTodo rel1', 'removeFolder 1.2.0'], 'the steps before, undone in reverse: the agent group too');
        const cs = fakePorts({ fail: 'materialise', changeSet: { id: 'cs1', release: 'app@1.2.0', started: false } });
        await startRelease(cs.ports, { product: 'app', kind: 'minor' }, USER);
        assert.deepEqual(cs.log.slice(-5), ['releaseLease app@1.x', 'takeDownGroups app@1.2.0', 'deleteLane rel-app-1_2_0', 'deleteTodo rel1', 'removeFolder 1.2.0'], 'the lease released too');
        const lane = fakePorts({ fail: 'lane' });
        await startRelease(lane.ports, { product: 'app', kind: 'minor' }, USER);
        assert.deepEqual(lane.log.slice(-2), ['deleteTodo rel1', 'removeFolder 1.2.0']);
        const folder = fakePorts({ fail: 'folder' });
        assert.equal((await startRelease(folder.ports, { product: 'app', kind: 'minor' }, USER) as Json).code, 'folderFailed');
        assert.deepEqual(folder.log, ['folder 1.2.0 minor 1.x 1.1.0'], 'nothing to undo');
        // A planned folder put back as it was.
        const planned = fakePorts({ fail: 'todo', releases: [...RELEASED, { version: '1.2.0', status: 'planned', kind: 'minor', line: '1.x', base: '1.1.0', onlyPrm: true }] });
        await startRelease(planned.ports, { product: 'app', version: '1.2.0' }, USER);
        assert.deepEqual(planned.log.slice(-2), ['removeFolder 1.2.0', 'abandon 1.2.0']);
    });

    test('RTL-4: the refusals', async () => {
        const code = async (o: Parameters<typeof fakePorts>[0], input: Json): Promise<[string, string[]]> => {
            const f = fakePorts(o);
            const r: Json = await startRelease(f.ports, { product: 'app', kind: 'minor', ...input }, USER);
            return [r.code, f.log];
        };
        assert.deepEqual(await code({}, { product: 'ghost' }), ['unknownProduct', []]);
        assert.deepEqual(await code({}, { kind: 'big' }), ['usageError', []]);
        assert.deepEqual(await code({ releases: [] }, {}), ['nothingReleased', []]);
        assert.deepEqual(await code({ todo: 'rel9' }, {}), ['releaseTodoExists', []]);
        assert.deepEqual(await code({ releases: [...RELEASED, { version: '1.2.0', status: 'planned', onlyPrm: false }] }, {}), ['releaseExists', []], 'a folder with documents');
        assert.deepEqual(await code({ lane: true }, {}), ['laneExists', []]);
        assert.deepEqual(await code({ releases: [...RELEASED, { version: '1.1.5', status: 'inWork', onlyPrm: false }] }, { version: '1.1.6', base: '1.1.5' }), ['baseNotReleased', []]);
        assert.deepEqual(await code({ folder: false }, {}), ['repositoryNotCloned', []]);
        assert.deepEqual(await code({ held: true }, {}), ['held', []]);
        assert.deepEqual(await code({ changeSet: { id: 'cs1', release: 'app@1.1.5', started: true } }, { changeSet: 'cs1' }), ['changeSetStarted', []]);
        assert.deepEqual(await code({}, { changeSet: 'nope' }), ['unknownChangeSet', []]);
    });

    test('RTL-5: the ask', async () => {
        const run = async (caller: Json, kind: string, answer = true): Promise<[boolean, number, number]> => {
            const f = fakePorts({ answer });
            const r: Json = await startRelease(f.ports, { product: 'app', kind }, caller);
            return [r.ok, f.asks.length, f.log.length];
        };
        assert.deepEqual(await run({ actor: 'agent', run: 'planning' }, 'minor'), [true, 0, 7], 'the planning lane\'s process: no ask');
        assert.deepEqual(await run({ actor: 'agent', run: 'planning' }, 'emergency'), [true, 1, 7], 'an agent\'s emergency asks');
        assert.deepEqual(await run({ actor: 'agent', run: 'planning' }, 'major'), [true, 1, 7], 'an agent\'s major asks');
        assert.deepEqual(await run({ actor: 'agent', run: 'default' }, 'minor'), [true, 1, 7], 'from elsewhere: an ask');
        assert.deepEqual(await run({ actor: 'agent', run: 'default' }, 'minor', false), [false, 1, 0], 'declined: nothing written');
        assert.deepEqual(await run(USER, 'major'), [true, 0, 7], 'yours: no ask');
        // The one confirmation covers the release's agent group (relgroups1): no ask per group.
        const asked = fakePorts();
        await startRelease(asked.ports, { product: 'app', kind: 'minor' }, { actor: 'agent', run: 'default' });
        assert.equal(asked.asks.length, 1);
        assert.match(asked.asks[0], /the lane rel-app-1_2_0 \(the supervisor of the agent group app@1\.2\.0\)/);
        const f = fakePorts();
        const t = JSON.parse(await withTiming('tomAi_startRelease:typical', () => startReleaseImpl(f.ports, { product: 'app', kind: 'patch' }, USER)));
        assert.equal(t.release, 'app@1.1.2');
    });

    test('RTL-6: the read tools and the dependency check', async () => {
        const view = linesScenario();
        const list = JSON.parse(await withTiming('tomAi_listReleases:typical', async () => listReleasesImpl(() => view, {})));
        assert.equal(list.ok, true);
        assert.equal(list.releases.length, 6);
        const row = list.releases.find((x: Json) => x.release === 'app@1.2.0');
        assert.deepEqual([row.status, row.light, row.lightLabel, row.line], ['inWork', 'waiting', 'waiting', '1.x']);
        assert.deepEqual(JSON.parse(listReleasesImpl(() => view, { state: 'inWork' })).releases.map((x: Json) => x.version).sort(), ['1.2.0', '2.0.0']);
        assert.equal(JSON.parse(listReleasesImpl(() => view, { product: 'core' })).releases.length, 0);
        assert.equal(JSON.parse(listReleasesImpl(() => view, { quest: 'elsewhere' })).releases.length, 0);
        assert.equal(JSON.parse(listReleasesImpl(() => undefined, {})).code, 'noReleaseView');
        assert.equal(JSON.parse(listReleasesImpl(() => view, { state: 'odd' as never })).code, 'usageError');

        // The incoming requests: the product filter, the direction.
        const fx = releaseFixture('10_rcy12_req');
        after(() => fx.cleanup());
        const asked: string[] = [];
        const deps = {
            ports: { candidates: {} } as Json, windowQuest: () => 'q', products: () => ['app', 'lib'],
            requests: {
                incomingRequests: ((_p: unknown, ref: string) => { asked.push(ref); return { ok: true, quest: 'q', product: ref.split('@')[0], requests: [{ member: `q/${ref}-m`, record: 'x/1', title: 'T' }] }; }) as Json,
                sentRequests: ((_p: unknown, quest: string, product: string | undefined, whole: boolean) => [{ todo: 'q/t1', record: 'p/c1', title: 'Sent', provider: 'core@core', status: 'accepted', quest, product, whole }, { todo: 'q/t2', record: 'p/c2', title: 'Old', provider: 'core@core', status: 'refused' }]) as Json,
            },
        };
        {
            const all = JSON.parse(await withTiming('tomAi_listIncomingRequests:typical', async () => listIncomingRequestsImpl(deps, {})));
            assert.deepEqual([all.direction, asked, all.requests.map((r: Json) => r.product)], ['incoming', ['app@q', 'lib@q'], ['app@q', 'lib@q']]);
            asked.length = 0;
            const one = JSON.parse(listIncomingRequestsImpl(deps, { product: 'lib' }));
            assert.deepEqual([asked, one.requests.length, one.requests[0].status], [['lib@q'], 1, 'proposed']);
            assert.equal(JSON.parse(listIncomingRequestsImpl(deps, { status: 'accepted' })).requests.length, 0, 'incoming requests are proposed');
            const sent = JSON.parse(listIncomingRequestsImpl(deps, { direction: 'sent', product: 'app', status: 'accepted' }));
            assert.deepEqual([sent.direction, sent.requests.map((r: Json) => [r.todo, r.product, r.whole])], ['sent', [['q/t1', 'app', false]]]);
            assert.equal(JSON.parse(listIncomingRequestsImpl(deps, { direction: 'sent' })).requests.length, 2);
            assert.equal(JSON.parse(listIncomingRequestsImpl(deps, { direction: 'up' as never })).code, 'usageError');
        }

        // The dependency check: every path an argument, the result kept.
        const runs: Array<{ args: string[]; cwd: string }> = [];
        const answer = JSON.parse(await withTiming('tomAi_checkDependencies:typical', () => checkDependenciesImpl({
            release: fx.deps(),
            run: async (args, cwd) => { runs.push({ args, cwd }); return { exitCode: 1, stdout: '{"outcome":"findings","findings":[{"code":"depUnfiled","entry":"DEP-1"}]}\n', stderr: '' }; },
        }, { release: 'app@1.1.0' })));
        assert.deepEqual([answer.ok, answer.clean, answer.findingCount, answer.release], [true, false, 1, 'app@1.1.0']);
        assert.equal(argOf(runs[0].args, '--prm'), path.join(fx.folder('1.1.0'), 'app.prm.tomspecs.yaml'));
        assert.equal(argOf(runs[0].args, '--quests-root'), path.join(fx.ws, '_ai', 'quests'));
        assert.equal(argOf(runs[0].args, '--blueprint'), path.join(fx.folder('1.1.0'), 'documents', 'app.sbp.tomspecs.yaml'));
        assert.deepEqual(argsOf(runs[0].args, '--prm-set'), [], 'no other open PRM');
        assert.ok(runs[0].args.includes('--json'));
        const kept = JSON.parse(fs.readFileSync(path.join(fx.folder('1.1.0'), 'results', 'dep-check.json'), 'utf8'));
        assert.deepEqual([kept.findings.length, typeof kept.at], [1, 'string']);
        assert.equal(JSON.parse(await checkDependenciesImpl({ release: fx.deps() }, { release: 'app@9.9.9' })).code, 'unknownRelease');

        // Each registered, read-only where it reads, documented.
        const doc = read('doc', 'llm_tools.md');
        for (const t of [LIST_RELEASES_TOOL, START_RELEASE_TOOL, LIST_INCOMING_REQUESTS_TOOL, CHECK_DEPENDENCIES_TOOL]) {
            assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes(t.name), t.name);
            assert.ok(Object.values(CATEGORY_MAP).some((l) => l.includes(t.name)), t.name);
            assert.match(doc, new RegExp(`\\| \`${t.name}\` \\|`), t.name);
            assert.match(doc, new RegExp(`### \`${t.name}\``), t.name);
            assert.equal(t.readOnly, t.name !== 'tomAi_startRelease', t.name);
        }
        assert.match(doc, /### `tomAi_getReleaseState`/);
    });

    test('RTL-7: the view entry points', async () => {
        // The command's arguments.
        assert.deepEqual(startArgsOf('app@q'), { product: 'app@q', confirmed: false });
        assert.deepEqual(startArgsOf({ release: 'app@1.2.0' }), { release: 'app@1.2.0', confirmed: false });
        assert.deepEqual(startArgsOf({ kind: 'product', productRef: 'app@q', product: 'app' }), { product: 'app@q', kind: 'product', confirmed: false }, 'a RELEASES row');
        assert.deepEqual(startArgsOf({ product: 'app@q', kind: 'emergency', candidate: 'q/c1', fromView: true }), { product: 'app@q', kind: 'emergency', confirmed: true }, 'the issue views: confirmed there');
        assert.equal(releaseOfArg({ release: { ref: 'app@1.2.0' } }), 'app@1.2.0');
        assert.equal(releaseOfArg('app@1.2.0'), 'app@1.2.0');
        // The dialog: kind, version (the proposal), base (the proposal first).
        const seen: string[] = [];
        const started: Json[] = [];
        const cmd = (kind?: string, version?: string, base?: string): ReleaseStartCommand => new ReleaseStartCommand({
            windowQuest: () => 'q',
            releases: () => [...RELEASED, { version: '1.3.0', status: 'planned', kind: 'minor', line: '1.x', base: '1.1.0', onlyPrm: true }],
            pickKind: async () => { seen.push('kind'); return kind; },
            inputVersion: async (_p, k, proposal) => { seen.push(`version ${k} ${proposal}`); return version ?? proposal; },
            pickBase: async (_p, released, proposal) => { seen.push(`base ${released.join(',')} ${proposal}`); return base ?? proposal; },
            start: async (input) => { started.push(input); return { ok: true, release: `${input.product}:${input.version}` }; },
            tell: () => undefined,
        });
        await cmd('minor').run({ product: 'app' });
        assert.deepEqual(seen, ['kind', 'version minor 1.2.0', 'base 1.0.0,1.1.0,1.1.1 1.1.0']);
        assert.deepEqual(started.at(-1), { product: 'app@q', kind: 'minor', version: '1.2.0', base: '1.1.0', fromView: true });
        seen.length = 0;
        await cmd().run({ release: 'app@1.3.0' });
        assert.deepEqual([seen, started.at(-1)], [[], { product: 'app@q', kind: 'minor', version: '1.3.0', fromView: true }], 'a planned release: its kind and base from its PRM');
        await cmd().run({ product: 'app@q', kind: 'emergency', fromView: true });
        assert.deepEqual(started.at(-1), { product: 'app@q', kind: 'emergency', fromView: true }, 'confirmed in the view: no dialog');
        assert.equal((await cmd(undefined).run('app') as Json).code, 'cancelled');
        // The RELEASES menus, the commands, activation.
        const pkg = JSON.parse(read('package.json'));
        const menu = pkg.contributes.menus['view/item/context'];
        assert.ok(menu.some((m: Json) => m.command === 'tomAi.startRelease' && m.when === 'view == tomAi.releases && viewItem == tomRelease.product'));
        assert.ok(menu.some((m: Json) => m.command === 'tomAi.releases.checkDependencies' && m.when === 'view == tomAi.releases && viewItem == tomRelease.release'));
        assert.equal(pkg.contributes.commands.find((c: Json) => c.command === 'tomAi.startRelease')?.title, '@T: Start Release…');
        assert.match(read('src', 'extension.ts'), /registerReleaseStart\(context\)/);
        // The DEPENDENCIES button and the explorer's buttons call their tools.
        assert.match(read('media', 'releaseSidebar', 'main.js'), /btn\('checkDependencies', 'Check dependencies'\)/);
        assert.match(read('src', 'handlers', 'releaseSidebarViews-handler.ts'), /case 'checkDependencies':[\s\S]{0,200}execute\(CHECK_DEPENDENCIES_COMMAND, r\.ref\)/);
        assert.deepEqual(toolCallOf('app@1.2.0', { type: 'checkDeps' }), { tool: 'tomAi_checkDependencies', input: { release: 'app@1.2.0' }, action: 'Check dependencies' });
        assert.deepEqual(toolCallOf('app@1.2.0', { type: 'releaseNotes' })?.tool, 'tomAi_releaseNotes');
        assert.deepEqual(toolCallOf('app@1.2.0', { type: 'releaseView' })?.tool, 'tomAi_releaseView');
        // PRODUCT MANAGEMENT, the PRODUCT view and RELEASE PLANNING call the command.
        assert.match(read('src', 'handlers', 'productManagement-handler.ts'), /startRelease: 'tomAi\.startRelease'/);
        assert.match(read('src', 'handlers', 'productSidebarViews-handler.ts'), /execute\(START_RELEASE_COMMAND, \{ product \}\)/);
        assert.match(read('src', 'handlers', 'releasePlanning-handler.ts'), /executeCommand\(START_RELEASE_COMMAND, \{ release: msg\.release \}\)/);
    });
});
