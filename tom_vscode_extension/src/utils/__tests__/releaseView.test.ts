/**
 * The release view (utils/releaseView.ts, release_cycles 10_rcy2), the window selection's clean-up
 * (services/windowSelection.ts) and the watcher (services/releaseViewWatcher.ts), on the fixture tree
 * `fixtures/release-view/` copied into a sandbox:
 *
 *   - quest `q` records the products `app` and `lib` (sharing the project `shared_lib`), `away` (its folder in a
 *     repository not cloned here) and `old` (the old layout); `app` has four released releases, 1.5.0 in work (the
 *     conformance PRM: a dependency on `core@2.4.0`, an open synchronization point) with its release todo, phase todo
 *     and members (one in quest `core`), 1.6.0 planned by its PRM and 1.7.0 planned by its change-set group; `lib`
 *     has 1.0.0 in work without a release todo;
 *   - quest `core` has the product `core` with the planned 2.4.0 (planned release 2027-06-01) and the member todo;
 *   - quest `orphan` has no products and a release todo of `ghost`.
 *
 *   RV-1  per product the releases in work, planned (PRM and change-set group) and released, newest first, three
 *         released listed (`releasedTotal` 4), all with `releasedLimit: 'all'`; two products of one quest with a shared
 *         project; the release todo, its process (position, iteration, gates passed, variables, lane) and phase todos
 *         (the member of another quest marked); the PRM parts
 *   RV-2  each light from a fixture producing it: waiting (a phase hold, a dependency not agreed), running (an item of
 *         the lane sending), needsYou (a member decision-needed; an open ask of the lane), error (an item in error; a PRM
 *         that does not validate, with the runtime's findings), idle
 *   RV-3  atRisk: the provider's planned release after the dependency's needed-by date
 *   RV-4  `since`: nothingNew while no input changed, a new stamp once one did
 *   RV-5  narrowed to a product and to a release
 *   RV-6  the cache: only a changed PRM is parsed again; a touch without a change is not
 *   RV-7  the marked states: windowClosed, notOnThisMachine (from the todo files, PRM unavailable), noReleaseTodo,
 *         noProcess, notMigrated, productUnknown
 *   RV-8  the selection: a release selected with its product; a gone release cleared; another product clears it; the
 *         watcher fires once per burst and runs the clean-up first
 *   RV-9  (depriskdedup1) at a gate the open deadlines at risk are in the reasons — a dependency change not delivered
 *         whose needed-by phase the gate leads into, with its interface — beside the open synchronization points;
 *         not at a step that is no gate
 */

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { SomModelService } from '../../services/som-model-service.js';
import { buildReleaseView, clearReleaseViewCache, releaseViewCacheStats, type ReleaseModel, type ReleaseViewSources, type ReleaseQueueItem } from '../releaseView.js';
import type { WindowStateInput } from '../questWindowStatus.js';
import type { NotificationEvent } from '../notificationEvents.js';
import { WindowSelection } from '../../services/windowSelection.js';
import { ReleaseViewWatcher, releaseViewTargets } from '../../services/releaseViewWatcher.js';

const EXT = path.join(__dirname, '..', '..', '..');
const FIXTURE = path.join(EXT, 'src', 'utils', '__tests__', 'fixtures', 'release-view');
const NOW = Date.parse('2026-12-17T10:00:00Z');

let ws = '';
before(() => {
    ws = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261217_10_rcy2_view-')));
    fs.cpSync(FIXTURE, ws, { recursive: true });
});
after(() => fs.rmSync(ws, { recursive: true, force: true }));

function sources(o: { windows?: WindowStateInput[]; items?: ReleaseQueueItem[]; events?: NotificationEvent[]; quests?: string[] } = {}): ReleaseViewSources {
    return {
        root: ws,
        questsRoot: path.join(ws, '_ai', 'quests'),
        quests: () => o.quests ?? ['core', 'orphan', 'q'],
        spec: SomModelService.instance,
        repositoryOf: (abs) => (abs.includes(`${path.sep}away`) ? { path: 'away_repo', cloned: false } : { path: '.', cloned: true }),
        processPhases: () => [{ id: 'phase2', steps: ['gate2'] }, { id: 'phase3', steps: ['deepening', 'gate3'] }],
        windows: () => o.windows ?? [],
        queueItems: () => o.items ?? [],
        notifications: () => o.events ?? [],
        nowMs: () => NOW,
    };
}

const window = (quest: string, runs: Array<{ run: string; state: string }> = []): WindowStateInput =>
    ({ windowId: `w-${quest}`, workspace: 'ws', activeQuest: quest, heartbeat: new Date(NOW).toISOString(), runs }) as unknown as WindowStateInput;

const release = (s: ReleaseViewSources, ref: string): ReleaseModel => {
    const answer = buildReleaseView(s, { release: ref, releasedLimit: 'all' });
    const all = answer.products.flatMap((p) => [...p.inWork, ...p.planned, ...p.released]);
    const r = all.find((x) => x.ref === ref);
    assert.ok(r, `${ref} is in the view: ${all.map((x) => x.ref).join(', ')}`);
    return r!;
};

const put = (rel: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true }); fs.writeFileSync(path.join(ws, rel), text); };

describe('the release view (10_rcy2)', () => {
    test('RV-1: products and their releases', () => {
        const answer = buildReleaseView(sources({ windows: [window('q')] }));
        const app = answer.products.find((p) => p.ref === 'app@q')!;
        const lib = answer.products.find((p) => p.ref === 'lib@q')!;
        assert.deepEqual(app.projects, ['app_server', 'shared_lib']);
        assert.deepEqual(lib.projects, ['shared_lib'], 'a project shared by two products');
        assert.deepEqual(app.inWork.map((r) => r.version), ['1.5.0']);
        assert.deepEqual(app.planned.map((r) => r.version), ['1.7.0', '1.6.0']);
        assert.equal(app.planned[0].changeSetGroup?.id, 'cs_aa-app-170');
        assert.deepEqual(app.released.map((r) => r.version), ['1.3.0', '1.2.0', '1.1.0'], 'three released, newest first');
        assert.equal(app.releasedTotal, 4);
        assert.equal(buildReleaseView(sources(), { product: 'app@q', releasedLimit: 'all' }).products[0].released.length, 4);

        const r = app.inWork[0];
        assert.equal(r.releaseTodo?.id, 'rel1_aa-app-150');
        assert.deepEqual(r.releaseTodo?.process && {
            phase: r.releaseTodo.process.phase, step: r.releaseTodo.process.step, stepIteration: r.releaseTodo.process.stepIteration,
            run: r.releaseTodo.process.run, gatesPassed: r.releaseTodo.process.gatesPassed, version: r.releaseTodo.process.variables['release-version'],
        }, { phase: 'phase3', step: 'deepening', stepIteration: 2, run: 'rel-app-1_5_0', gatesPassed: ['phase2/gate2'], version: '1.5.0' });
        assert.deepEqual(r.phaseTodos.map((p) => [p.id, p.releasePhase, p.members.map((m) => [m.ref, m.otherQuest])]),
            [['ph1_aa-phase3', 'phase3', [['q/m1_aa-member', false], ['core/c1_aa-core-work', true]]]]);
        assert.equal(r.prm?.release.version, '1.5.0');
        assert.equal(r.prm?.changeItems.length, 6);
        assert.equal(r.prm?.dependencyChanges[0].id, 'DEP-1');
        assert.equal(r.prm?.syncPoints.length, 1);
        assert.ok(Array.isArray(r.prm?.defects));
    });

    test('RV-2: each light', () => {
        const waiting = release(sources({ windows: [window('q')] }), 'app@1.5.0');
        assert.equal(waiting.light, 'waiting');
        assert.ok(waiting.reasons.includes('phase hold: core/c1_aa-core-work in quest core'), waiting.reasons.join('; '));
        assert.ok(waiting.reasons.includes('dependency DEP-1 is not agreed'));

        const sending: ReleaseQueueItem = { quest: 'q', run: 'rel-app-1_5_0', status: 'sending', todos: ['rel1_aa-app-150'] };
        assert.equal(release(sources({ items: [sending] }), 'app@1.5.0').light, 'running');
        assert.equal(release(sources({ windows: [window('q', [{ run: 'rel-app-1_5_0', state: 'running' }])] }), 'app@1.5.0').light, 'running');

        const ask: NotificationEvent = { id: 'e1', type: 'askOpened', at: '2026-12-17T09:00:00Z', windowId: 'w', quest: 'q', run: 'rel-app-1_5_0', who: { kind: 'agent' }, user: { key: 'k1', title: 'Which?' } } as NotificationEvent;
        assert.equal(release(sources({ events: [ask] }), 'app@1.5.0').light, 'needsYou');
        const closed = { ...ask, id: 'e2', type: 'askClosed' } as NotificationEvent;
        assert.equal(release(sources({ events: [ask, closed] }), 'app@1.5.0').light, 'waiting', 'an answered ask needs nobody');

        const todos = path.join(ws, '_ai/quests/q/todos.q.todo.yaml');
        const text = fs.readFileSync(todos, 'utf8');
        fs.writeFileSync(todos, text.replace("title: Member of phase 3\n    description: Own work of phase 3.\n    status: in-progress", "title: Member of phase 3\n    description: Own work of phase 3.\n    status: decision-needed"));
        try {
            const needs = release(sources(), 'app@1.5.0');
            assert.equal(needs.light, 'needsYou');
            assert.ok(needs.reasons.includes('q/m1_aa-member needs your decision'));
        } finally { fs.writeFileSync(todos, text); }

        assert.equal(release(sources({ items: [{ ...sending, status: 'error' }] }), 'app@1.5.0').light, 'error');
        assert.equal(release(sources(), 'lib@1.0.0').light, 'idle');
        const prm = path.join(ws, 'products/lib/releases/1.0.0/lib.prm.tomspecs.yaml');
        const good = fs.readFileSync(prm, 'utf8');
        fs.writeFileSync(prm, good.replace('initial', 'weirdkind'));
        try {
            const bad = release(sources(), 'lib@1.0.0');
            assert.equal(bad.light, 'error');
            assert.match(bad.prmError!.message, /does not validate/);
            assert.equal(bad.prmError!.findings[0].code, 'enumValueUnknown');
            assert.equal(bad.prm, undefined, 'nothing else from that PRM');
        } finally { fs.writeFileSync(prm, good); }
    });

    test('RV-3: atRisk from the provider\'s later planned release', () => {
        const r = release(sources(), 'app@1.5.0');
        assert.equal(r.atRisk, true);
        assert.deepEqual(r.atRiskReasons, ['dependency DEP-1: available 2027-06-01, needed by 2027-03-15']);
        assert.equal(release(sources(), 'lib@1.0.0').atRisk, false);
    });

    test('RV-9: the open deadlines at risk at the gate', () => {
        const todoFile = path.join(ws, '_ai', 'quests', 'q', 'todos.q.todo.yaml');
        const text = fs.readFileSync(todoFile, 'utf8');
        const atStep = 'phase: phase3\n          phaseIteration: 1\n          step: deepening\n';
        assert.ok(text.includes(atStep), 'the fixture\'s position');
        try {
            fs.writeFileSync(todoFile, text.replace(atStep, 'phase: phase3\n          phaseIteration: 1\n          step: gate3\n'));
            const r = release(sources(), 'app@1.5.0');
            assert.ok(r.atRiskReasons.includes('dependency DEP-1: needed by byContract phase4 (SBP/EXTINT-ITEM-LST-1), not available, at phase3/gate3'), r.atRiskReasons.join('\n'));
            assert.ok(r.atRiskReasons.some((x) => /^synchronization point /.test(x)), 'beside the synchronization points');
        } finally {
            fs.writeFileSync(todoFile, text);
        }
        assert.ok(!release(sources(), 'app@1.5.0').atRiskReasons.some((x) => /needed by byContract/.test(x)), 'not at a step that is no gate');
    });

    test('RV-4: since', () => {
        const first = buildReleaseView(sources());
        const again = buildReleaseView(sources(), { since: first.stamp });
        assert.equal(again.nothingNew, true);
        assert.deepEqual(again.products, []);
        put('_ai/quests/core/todos.core.todo.yaml', fs.readFileSync(path.join(ws, '_ai/quests/core/todos.core.todo.yaml'), 'utf8').replace('not-started', 'in-progress'));
        const changed = buildReleaseView(sources(), { since: first.stamp });
        assert.equal(changed.nothingNew, undefined);
        assert.notEqual(changed.stamp, first.stamp);
    });

    test('RV-5: narrowed to a product, to a release', () => {
        const lib = buildReleaseView(sources(), { product: 'lib@q' });
        assert.deepEqual(lib.products.map((p) => p.ref), ['lib@q']);
        assert.deepEqual(lib.unknownProducts, []);
        const one = buildReleaseView(sources(), { release: 'app@1.6.0' });
        assert.deepEqual(one.products.map((p) => p.ref), ['app@q']);
        assert.deepEqual([...one.products[0].inWork, ...one.products[0].planned, ...one.products[0].released].map((r) => r.ref), ['app@1.6.0']);
    });

    test('RV-6: the cache parses only a changed PRM', () => {
        clearReleaseViewCache();
        buildReleaseView(sources(), { releasedLimit: 'all' });
        const first = releaseViewCacheStats().parses;
        assert.ok(first >= 8, `every PRM parsed once (${first})`);
        buildReleaseView(sources(), { releasedLimit: 'all' });
        assert.equal(releaseViewCacheStats().parses, first, 'nothing changed: nothing parsed');
        const prm = path.join(ws, 'products/app/releases/1.6.0/app.prm.tomspecs.yaml');
        const later = new Date(Date.now() + 5000);
        fs.utimesSync(prm, later, later);
        buildReleaseView(sources(), { releasedLimit: 'all' });
        assert.equal(releaseViewCacheStats().parses, first, 'a touch without a change: the hash matches');
        fs.appendFileSync(prm, '        plannedRelease: |2-\n          2027-09-01\n');
        const r = release(sources(), 'app@1.6.0');
        assert.equal(releaseViewCacheStats().parses, first + 1, 'only the changed PRM');
        assert.equal(r.prm?.release.plannedRelease, '2027-09-01');
    });

    test('RV-7: the marked states', () => {
        const answer = buildReleaseView(sources({ windows: [window('core')] }));
        const p = (ref: string) => answer.products.find((x) => x.ref === ref)!;
        assert.ok(p('app@q').marks.includes('windowClosed'));
        assert.ok(!p('core@core').marks.includes('windowClosed'), 'its window is alive');
        assert.ok(release(sources(), 'app@1.5.0').marks.includes('windowClosed'));

        const away = p('away@q');
        assert.ok(away.marks.includes('notOnThisMachine'));
        assert.equal(away.repository, 'away_repo');
        const awayRelease = away.inWork[0];
        assert.equal(awayRelease.ref, 'away@1.0.0', 'the release from the todo files');
        assert.ok(awayRelease.marks.includes('notOnThisMachine') && awayRelease.marks.includes('prmUnavailable'));
        assert.equal(awayRelease.prm, undefined);

        assert.ok(release(sources(), 'lib@1.0.0').marks.includes('noReleaseTodo'));
        assert.deepEqual(p('old@q').marks, ['windowClosed', 'notMigrated']);

        const todos = path.join(ws, '_ai/quests/q/todos.q.todo.yaml');
        const text = fs.readFileSync(todos, 'utf8');
        fs.writeFileSync(todos, text.replace('step: deepening\n          stepIteration: 2\n        variables', 'step: nowhere\n          stepIteration: 2\n        variables'));
        try {
            const r = release(sources(), 'app@1.5.0');
            assert.ok(r.marks.includes('noProcess'));
            assert.match(r.releaseTodo!.processProblem!, /phase3\/nowhere, a position the process does not have/);
        } finally { fs.writeFileSync(todos, text); }

        assert.deepEqual(answer.unknownProducts, [{ quest: 'orphan', releaseTodos: [{ id: 'relghost1_aa-ghost', release: 'ghost@1.0.0' }], mark: 'productUnknown' }]);
        assert.ok(!answer.products.some((x) => x.quest === 'orphan'), 'a quest without products has no product entry');
    });

    test('RV-8: the selection and the watcher', async () => {
        const store = new Map<string, unknown>();
        const sel = new WindowSelection({ state: { get: (k) => store.get(k) as never, update: (k, v) => { store.set(k, v); } }, questsRoot: () => path.join(ws, '_ai', 'quests'), windowQuest: () => 'q' });
        assert.equal((await sel.selectRelease('app@1.5.0')).ok, true);
        assert.deepEqual([sel.getSelection().product?.ref, sel.getSelection().release?.ref], ['app@q', 'app@1.5.0'], 'the release selects its product');
        assert.equal(await sel.clearGone(() => true), false);
        assert.equal(await sel.clearGone((q, p, v) => !(p === 'app' && v === '1.5.0')), true);
        assert.equal(sel.getSelection().release, undefined, 'a gone release is cleared');
        assert.equal(sel.getSelection().product?.ref, 'app@q');
        await sel.selectRelease('app@1.6.0');
        await sel.selectProduct('lib@q');
        assert.deepEqual([sel.getSelection().product?.ref, sel.getSelection().release], ['lib@q', undefined], 'another product clears the release');

        const callbacks: Array<() => void> = [];
        const timers: Array<() => void> = [];
        const order: string[] = [];
        const watcher = new ReleaseViewWatcher({
            targets: () => releaseViewTargets({ root: ws, questsRoot: path.join(ws, '_ai', 'quests'), notificationLog: '/n/events.jsonl' }),
            watch: (_t, cb) => { callbacks.push(cb); return { dispose: () => undefined }; },
            onSettled: () => { order.push('settled'); },
            scheduler: { set: (h) => { timers.push(h); return timers.length; }, clear: (i) => { timers[i - 1] = () => undefined; } },
        });
        assert.equal(callbacks.length, 6, 'the todo files, quest records, PRMs, results, evidence and the notification log');
        watcher.onDidChange(() => order.push('changed'));
        callbacks[0](); callbacks[2](); callbacks[5]();
        for (const t of timers) { t(); }
        await new Promise((r) => setImmediate(r));
        assert.deepEqual(order, ['settled', 'changed'], 'one event for a burst, after the clean-up');
        watcher.dispose();
    });
});
