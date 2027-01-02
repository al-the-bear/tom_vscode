/**
 * The DEPLOY AND PUBLISH view's actions (services/deployActions.ts; tom_deploy `tom_deploy/doc/model.md` § 11.3,
 * tom_deploy dpvsx3): every action of the example answer mapped to what it starts or opens.
 *
 *   DPA-1 the setups and the target setups: setup-project and setup-common start deploy_project_setup /
 *         deploy_common_setup on the product's setup todo in its hidden lane; reconfigure starts the kind's
 *         deploy_setup_<kind>; rotate-credentials the same with deploy-setup-scope credentials; every item carries
 *         deploy-action; no plan is asked where confirmPlan is not set
 *   DPA-2 the runs: run-development (one environment: taken as it is), run-release (the environment and the release
 *         picked), rollback — each plans first (deploykit :plan with the picked environment and release), the plan's
 *         steps and confirmations shown, started only when confirmed, with deploy-environment and deploy-release
 *   DPA-3 the product's actions: create-release (no plan), release-pipeline (plans on the product, no target)
 *   DPA-4 open-configuration and show-log open their file and queue nothing
 *   DPA-5 nothing starts: an action the answer does not list (also a target or product it does not have), a plan that
 *         is not allowed (its reasons shown), no plan (the error), a confirmation declined, a pick dismissed, a start in
 *         another quest, a queue refusal (its error)
 *   DPA-6 the hidden lane: made sure of before every queued item, right before the queue; a lane that cannot be
 *         created starts nothing (its error); an open action needs no lane
 *   DPA-7 Set up a product: the product asked, prepared (deploykit :setup --prepare), its project setup started in its
 *         lane with deploy-action setup-project; dismissed, a product already listed, a prepare error and a start in
 *         another quest start nothing
 *   DPA-8 Promote and Rollback (tom_deploy dpvsx4): promote picks the environment among those it lists, plans into it
 *         (no release), shows the plan and starts the kind's deploy_run_<kind> on the target's todo with deploy-action
 *         promote and deploy-environment; a rollback offered into several environments picks one the same way; a
 *         declined plan starts nothing
 */

/* eslint-disable @typescript-eslint/naming-convention -- the chat variables' names (deploy-action, deploy-environment, ...) */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { prepareProductAction, runDeployAction, type DeployActionPorts, type DeployPrepareDeps } from '../deployActions.js';
import { parseDeployStatus, type DeployActionRef, type DeployPlan, type DeployStatus } from '../../utils/deployStatus.js';
import { deployStatusFixture } from '../../utils/deployStatusFixture.js';
import type { DeployPlanRequest } from '../deployStatusSource.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const QUEST = 'q1';

/** model.md § 11.2's example answer, for q1. */
function status(): DeployStatus {
    const parsed = parseDeployStatus(deployStatusFixture(QUEST));
    assert.deepEqual(parsed.problems, []);
    return parsed.status!;
}

const ALLOWED = (request: DeployPlanRequest): DeployPlan => ({
    product: request.product, target: request.target, action: request.action, ...(request.environment ? { environment: request.environment } : {}),
    ...(request.release ? { release: request.release } : {}), allowed: true, reasons: [],
    steps: [{ target: 'app-image', action: request.action, why: 'stale', detail: 'not built yet' }, { target: request.target || request.product, action: request.action, why: 'requested', detail: 'backup, readiness-switch' }],
    confirmations: [{ id: 'backup', text: 'A backup of app-db is taken first.' }],
});

/** Ports that record every call and answer from a script. */
function ports(o: { picks?: Array<string | undefined>; confirm?: boolean; plan?: (r: DeployPlanRequest) => { plan?: DeployPlan; error?: string }; queue?: { ok: boolean; id?: string; error?: string }; lane?: { ok: boolean; error?: string } } = {}) {
    const calls: Json[] = [];
    const picks = [...(o.picks ?? [])];
    const p: DeployActionPorts = {
        pick: async (title, items) => { calls.push({ pick: title, items: [...items] }); return picks.shift(); },
        plan: async (request) => { calls.push({ plan: request }); return (o.plan ?? ((r) => ({ plan: ALLOWED(r) })))(request); },
        confirm: async (title, detail) => { calls.push({ confirm: title, detail }); return o.confirm ?? true; },
        openFile: async (file) => { calls.push({ open: file }); },
        ensureLane: async (run) => { calls.push({ lane: run }); return o.lane ?? { ok: true }; },
        queue: async (item) => { calls.push({ queue: item }); return o.queue ?? { ok: true, id: `item-${calls.length}` }; },
    };
    return { p, calls, queued: () => calls.filter((c) => c.queue).map((c) => c.queue), kinds: () => calls.map((c) => Object.keys(c)[0]) };
}

const target = (t: string, action: string): DeployActionRef => ({ product: 'advanced_sample', scope: 'target', target: t, action });
const product = (scope: 'product' | 'project' | 'common', action: string): DeployActionRef => ({ product: 'advanced_sample', scope, action });

describe('the DEPLOY AND PUBLISH actions', () => {
    test('DPA-1: the setups and the target setups', async () => {
        const cases: Array<[DeployActionRef, Json]> = [
            [product('project', 'setup-project'), { quest: QUEST, todo: 'advanced_sample_setup', process: 'deploy_project_setup', run: 'deploy-advanced_sample', variables: { 'deploy-action': 'setup-project' } }],
            [product('common', 'setup-common'), { quest: QUEST, todo: 'advanced_sample_setup', process: 'deploy_common_setup', run: 'deploy-advanced_sample', variables: { 'deploy-action': 'setup-common' } }],
            [target('compose', 'reconfigure'), { quest: QUEST, todo: 'advanced_sample_compose', process: 'deploy_setup_compose-deployment', run: 'deploy-advanced_sample', variables: { 'deploy-action': 'reconfigure' } }],
            [target('play', 'reconfigure'), { quest: QUEST, todo: 'advanced_sample_play', process: 'deploy_setup_google-play', run: 'deploy-advanced_sample', variables: { 'deploy-action': 'reconfigure' } }],
            [target('play', 'rotate-credentials'), { quest: QUEST, todo: 'advanced_sample_play', process: 'deploy_setup_google-play', run: 'deploy-advanced_sample', variables: { 'deploy-setup-scope': 'credentials', 'deploy-action': 'rotate-credentials' } }],
        ];
        for (const [ref, expected] of cases) {
            const r = ports();
            const result = await runDeployAction({ quest: QUEST, status: status(), ref }, r.p);
            assert.deepEqual(r.queued(), [expected], `${ref.scope} ${ref.target ?? ''} ${ref.action}`);
            assert.deepEqual(r.kinds(), ['lane', 'queue'], 'no pick, no plan: confirmPlan is not set');
            assert.match(result.message!, new RegExp(`started \\(${expected.process} on ${expected.todo} in deploy-advanced_sample\\)`));
            assert.match(result.itemId!, /^item-/);
        }
    });

    test('DPA-2: the runs plan first and start when confirmed', async () => {
        // run-development: one environment, taken as it is; no release.
        const dev = ports();
        const devResult = await runDeployAction({ quest: QUEST, status: status(), ref: target('compose', 'run-development') }, dev.p);
        assert.deepEqual(dev.kinds(), ['plan', 'confirm', 'lane', 'queue']);
        assert.deepEqual(dev.calls[0].plan, { quest: QUEST, product: 'advanced_sample', target: 'compose', action: 'run-development', environment: 'dev-mbp' });
        assert.match(dev.calls[1].confirm, /Run \(development\) — advanced_sample › compose \(into dev-mbp\): start it\?/);
        assert.equal(dev.calls[1].detail, '1. app-image — run-development (stale): not built yet\n2. compose — run-development: backup, readiness-switch\n\n• A backup of app-db is taken first.');
        assert.deepEqual(dev.queued()[0], { quest: QUEST, todo: 'advanced_sample_compose', process: 'deploy_run_compose-deployment', run: 'deploy-advanced_sample', variables: { 'deploy-action': 'run-development', 'deploy-environment': 'dev-mbp' } });
        assert.ok(devResult.message);
        // run-release: the environment and the release are picked.
        const rel = ports({ picks: ['production', '1.3.2'] });
        await runDeployAction({ quest: QUEST, status: status(), ref: target('compose', 'run-release') }, rel.p);
        assert.deepEqual(rel.kinds(), ['pick', 'pick', 'plan', 'confirm', 'lane', 'queue']);
        assert.deepEqual([rel.calls[0].items, rel.calls[1].items], [['integration', 'production'], ['1.4.0', '1.3.2']]);
        assert.deepEqual(rel.calls[2].plan, { quest: QUEST, product: 'advanced_sample', target: 'compose', action: 'run-release', environment: 'production', release: '1.3.2' });
        assert.deepEqual(rel.queued()[0].variables, { 'deploy-action': 'run-release', 'deploy-environment': 'production', 'deploy-release': '1.3.2' });
        // rollback: one environment.
        const back = ports();
        await runDeployAction({ quest: QUEST, status: status(), ref: target('compose', 'rollback') }, back.p);
        assert.deepEqual(back.kinds(), ['plan', 'confirm', 'lane', 'queue']);
        assert.deepEqual(back.queued()[0].variables, { 'deploy-action': 'rollback', 'deploy-environment': 'integration' });
    });

    test('DPA-3: the product\'s actions', async () => {
        const create = ports();
        await runDeployAction({ quest: QUEST, status: status(), ref: product('product', 'create-release') }, create.p);
        assert.deepEqual(create.queued(), [{ quest: QUEST, todo: 'advanced_sample_setup', process: 'deploy_release', run: 'deploy-advanced_sample', variables: { 'deploy-action': 'create-release' } }]);
        const pipeline = ports({ picks: ['integration'] });
        await runDeployAction({ quest: QUEST, status: status(), ref: product('product', 'release-pipeline') }, pipeline.p);
        assert.deepEqual(pipeline.kinds(), ['pick', 'plan', 'confirm', 'lane', 'queue'], 'two environments: picked; one release: taken');
        assert.deepEqual(pipeline.calls[1].plan, { quest: QUEST, product: 'advanced_sample', target: '', action: 'release-pipeline', environment: 'integration', release: '1.4.0' });
        assert.deepEqual(pipeline.queued()[0].variables, { 'deploy-release-mode': 'pipeline', 'deploy-action': 'release-pipeline', 'deploy-environment': 'integration', 'deploy-release': '1.4.0' });
    });

    test('DPA-4: open-configuration and show-log open their file', async () => {
        for (const [action, file] of [
            ['open-configuration', 'tom_ai/core/tom_core_samples/advanced_deploy/deploy/targets/compose.yaml'],
            ['show-log', '_ai/quests/tom_deploy/deploy/advanced_sample/state/runs/20270203-141055-compose.log'],
        ]) {
            const r = ports();
            const result = await runDeployAction({ quest: QUEST, status: status(), ref: target('compose', action) }, r.p);
            assert.deepEqual(r.calls, [{ open: file }], action);
            assert.deepEqual(result, {});
        }
    });

    test('DPA-5: nothing starts', async () => {
        const none = async (ref: DeployActionRef, o: Parameters<typeof ports>[0] = {}, quest = QUEST): Promise<{ result: Json; calls: Json[] }> => {
            const r = ports(o);
            const result = await runDeployAction({ quest, status: status(), ref }, r.p);
            assert.deepEqual(r.queued(), [], `${ref.action}: nothing queued`);
            return { result, calls: r.calls };
        };
        // Not listed: the play target offers no run; an unknown target; an unknown product; no answer at all.
        assert.match((await none(target('play', 'run-release'))).result.error, /deploykit does not offer "run-release" for advanced_sample › play now/);
        assert.match((await none(target('gone', 'reconfigure'))).result.error, /does not offer/);
        assert.match((await none({ product: 'other', scope: 'product', action: 'create-release' })).result.error, /does not offer/);
        const empty = ports();
        assert.match((await runDeployAction({ quest: QUEST, status: undefined, ref: product('product', 'create-release') }, empty.p)).error!, /does not offer/);
        // A plan that is not allowed: its reasons; no plan: the error.
        const refused = await none(target('compose', 'run-development'), {
            plan: (r) => ({ plan: { ...ALLOWED(r), allowed: false, steps: [], confirmations: [], reasons: [{ code: 'developmentIntoReleaseProfile', message: 'dev-mbp takes no development run.' }] } }),
        });
        assert.match(refused.result.error, /Run \(development\) — advanced_sample › compose is not allowed now: dev-mbp takes no development run\./);
        assert.ok(!refused.calls.some((c) => c.confirm), 'nothing to confirm');
        assert.match((await none(target('compose', 'rollback'), { plan: () => ({ error: 'deploykit was not found: the plan of this action cannot be shown, so it is not started' }) })).result.error, /deploykit was not found/);
        // Declined, dismissed: nothing, no message.
        assert.deepEqual((await none(target('compose', 'run-development'), { confirm: false })).result, {});
        assert.deepEqual((await none(target('compose', 'run-release'), { picks: [undefined] })).result, {});
        assert.deepEqual((await none(target('compose', 'run-release'), { picks: ['integration', undefined] })).result, {});
        // Another quest's start; a queue refusal.
        assert.match((await none(product('project', 'setup-project'), {}, 'q2')).result.error, /starts in the quest q1, this window's quest is q2/);
        const r = ports({ queue: { ok: false, error: 'the lane "default" runs no process' } });
        const refusedByQueue = await runDeployAction({ quest: QUEST, status: status(), ref: product('project', 'setup-project') }, r.p);
        assert.match(refusedByQueue.error!, /Re-run project setup — advanced_sample › project setup was not started: the lane "default" runs no process/);
    });

    test('DPA-6: the hidden lane', async () => {
        const r = ports();
        await runDeployAction({ quest: QUEST, status: status(), ref: product('project', 'setup-project') }, r.p);
        assert.deepEqual(r.kinds(), ['lane', 'queue'], 'the lane is made sure of right before the queue');
        assert.equal(r.calls[0].lane, 'deploy-advanced_sample');
        const run = ports({ picks: ['production', '1.3.2'] });
        await runDeployAction({ quest: QUEST, status: status(), ref: target('compose', 'run-release') }, run.p);
        assert.deepEqual(run.kinds().slice(-2), ['lane', 'queue'], 'after the picks, the plan and the confirmation');
        const failing = ports({ lane: { ok: false, error: 'the run name is taken' } });
        const result = await runDeployAction({ quest: QUEST, status: status(), ref: product('project', 'setup-project') }, failing.p);
        assert.match(result.error!, /was not started: the lane deploy-advanced_sample could not be created: the run name is taken/);
        assert.deepEqual(failing.queued(), [], 'nothing queued');
        const open = ports();
        await runDeployAction({ quest: QUEST, status: status(), ref: target('compose', 'open-configuration') }, open.p);
        assert.deepEqual(open.kinds(), ['open'], 'an open action needs no lane');
    });

    test('DPA-7: Set up a product', async () => {
        const start = { quest: QUEST, todo: 'shop_setup', process: 'deploy_project_setup', run: 'deploy-shop' };
        const prepareCalls: Json[] = [];
        const prep = (o: { product?: string; answer?: { start?: typeof start; error?: string } } = {}): DeployPrepareDeps => ({
            askProduct: async () => o.product,
            prepare: async (quest, p) => { prepareCalls.push([quest, p]); return o.answer ?? { start }; },
        });
        const r = ports();
        const result = await prepareProductAction({ quest: QUEST, status: status() }, prep({ product: ' shop ' }), r.p);
        assert.deepEqual(prepareCalls, [[QUEST, 'shop']]);
        assert.deepEqual(r.kinds(), ['lane', 'queue']);
        assert.deepEqual(r.queued(), [{ ...start, variables: { 'deploy-action': 'setup-project' } }]);
        assert.match(result.message!, /Set up a product — shop: started \(deploy_project_setup on shop_setup in deploy-shop\)/);
        // Nothing starts: dismissed, listed already, a prepare error, another quest.
        prepareCalls.length = 0;
        const none = ports();
        assert.deepEqual(await prepareProductAction({ quest: QUEST, status: status() }, prep({}), none.p), {});
        assert.match((await prepareProductAction({ quest: QUEST, status: status() }, prep({ product: 'advanced_sample' }), none.p)).error!, /advanced_sample is set up already/);
        assert.deepEqual(prepareCalls, [], 'a listed product is not prepared again');
        assert.match((await prepareProductAction({ quest: QUEST, status: undefined }, prep({ product: 'shop', answer: { error: 'productExists: shop is in products.yaml' } }), none.p)).error!, /Set up a product — shop: productExists/);
        assert.match((await prepareProductAction({ quest: QUEST, status: undefined }, prep({ product: 'shop', answer: { start: { ...start, quest: 'q2' } } }), none.p)).error!, /starts in the quest q2/);
        assert.deepEqual(none.calls, [], 'nothing queued, no lane made');
    });

    test('DPA-8: Promote and Rollback', async () => {
        const s = status();
        const compose = s.products[0].targets.find((t) => t.target === 'compose')!;
        const start = { quest: QUEST, todo: 'advanced_sample_compose', process: 'deploy_run_compose-deployment', run: 'deploy-advanced_sample' };
        compose.actions = [
            ...compose.actions.filter((a) => a.id !== 'rollback'),
            { id: 'promote', label: 'Promote', environments: ['integration', 'production'], start, confirmPlan: true },
            { id: 'rollback', label: 'Rollback', environments: ['integration', 'production'], start, confirmPlan: true },
        ];
        const promote = ports({ picks: ['production'] });
        const result = await runDeployAction({ quest: QUEST, status: s, ref: target('compose', 'promote') }, promote.p);
        assert.deepEqual(promote.kinds(), ['pick', 'plan', 'confirm', 'lane', 'queue']);
        assert.deepEqual(promote.calls[0].items, ['integration', 'production']);
        assert.deepEqual(promote.calls[1].plan, { quest: QUEST, product: 'advanced_sample', target: 'compose', action: 'promote', environment: 'production' });
        assert.match(promote.calls[2].confirm, /Promote — advanced_sample › compose \(into production\): start it\?/);
        assert.deepEqual(promote.queued(), [{ ...start, variables: { 'deploy-action': 'promote', 'deploy-environment': 'production' } }]);
        assert.match(result.message!, /Promote — advanced_sample › compose: started/);
        const back = ports({ picks: ['production'] });
        await runDeployAction({ quest: QUEST, status: s, ref: target('compose', 'rollback') }, back.p);
        assert.deepEqual(back.kinds(), ['pick', 'plan', 'confirm', 'lane', 'queue']);
        assert.deepEqual(back.queued()[0].variables, { 'deploy-action': 'rollback', 'deploy-environment': 'production' });
        const declined = ports({ picks: ['integration'], confirm: false });
        assert.deepEqual(await runDeployAction({ quest: QUEST, status: s, ref: target('compose', 'promote') }, declined.p), {});
        assert.deepEqual(declined.queued(), []);
    });
});
