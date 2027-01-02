/**
 * The status answer of `deploykit :status --json` as the DEPLOY AND PUBLISH view reads it (utils/deployStatus.ts,
 * utils/deployStatusFixture.ts; tom_deploy `tom_deploy/doc/model.md` § 11.2 – 11.3, tom_deploy dpvsx2).
 *
 *   DSP-1 the fixture reads without a problem: products, setup, targets (areas, states, stale, reasons, dependsOn,
 *         last run), actions (start, open, environments, releases, confirmPlan, variables), environments, releases; a
 *         release's manifest (tom_deploy dpvsx4) read when the answer names it, a development deployment (no release)
 *   DSP-2 the fixture is model.md § 11.2's example, unchanged (when the tom_deploy checkout is on this host); its
 *         quest is set throughout when one is given
 *   DSP-3 problems name their place: an unknown state, a missing field, an action that starts and opens nothing, a
 *         list that is none; a newer formatVersion and an answer that is no status are not read; deploykit's own
 *         error is answered as the error
 *   DSP-4 the filters: their options (products, environments of the deployments and of the targets, kinds); product,
 *         kind and environment keep what they name (the setup always stays); a filter naming nothing is dropped;
 *         targets grouped packaging / deployment / publishing, how many the filters left out
 *   DSP-5 actions and plans (tom_deploy dpvsx3): an action found only where the answer lists it (product, project and
 *         common setup, target); its chat variables; the run todos of a set of actions; model.md § 11.4's plan example
 *         read (when the checkout is here), a plan that is not allowed, deploykit's error, a broken plan; the plan's
 *         text
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import {
    DEPLOY_STATUS_FORMAT_VERSION, actionTodos, deployActionVariables, deployFilterOptions, deployPlanText, filterDeployStatus, findDeployAction,
    parseDeployPlan, parseDeployStatus, targetEnvironments, validDeployFilters,
    type DeployStatus,
} from '../deployStatus.js';
import { deployStatusFixture } from '../deployStatusFixture.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const EXT = path.resolve(__dirname, '..', '..', '..');
/** tom_deploy's model.md, in the workspace's tom_ai/deploy checkout. */
const MODEL_MD = path.resolve(EXT, '..', '..', 'deploy', 'tom_deploy', 'doc', 'model.md');

const fixture = (): DeployStatus => {
    const parsed = parseDeployStatus(deployStatusFixture());
    assert.deepEqual(parsed.problems, []);
    return parsed.status!;
};

/** A status of three products with targets of every area, for the filters. */
function wide(): DeployStatus {
    const answer = deployStatusFixture('q1') as Json;
    const p = answer.products[0];
    p.targets.push({
        target: 'app-image', kind: 'docker-image', title: 'App image', area: 'packaging', units: ['app'], state: 'not-set-up', stale: false,
        reasons: [{ code: 'setupIncomplete', message: 'Not set up.' }], dependsOn: [], last: null,
        actions: [{ id: 'setup', label: 'Set up', start: { quest: 'q1', todo: 'advanced_sample_app-image', process: 'deploy_setup_docker-image', run: 'deploy-advanced_sample' } }],
    });
    answer.products.push({
        ...JSON.parse(JSON.stringify(p)), product: 'tsm_relay', title: 'TSM relay',
        environments: [{ environment: 'production', profile: 'production', target: 'bigbeast', units: [] }],
        targets: [{ ...JSON.parse(JSON.stringify(p.targets[0])), target: 'relay', actions: [{ id: 'run-release', label: 'Run (release)', environments: ['production'], start: p.targets[0].actions[0].start }], last: null }],
    });
    const parsed = parseDeployStatus(answer);
    assert.deepEqual(parsed.problems, []);
    return parsed.status!;
}

describe('the deploykit status answer', () => {
    test('DSP-1: the fixture reads without a problem', () => {
        const s = fixture();
        assert.equal(s.formatVersion, DEPLOY_STATUS_FORMAT_VERSION);
        assert.equal(s.products.length, 1);
        const p = s.products[0];
        assert.equal(p.product, 'advanced_sample');
        assert.deepEqual([p.setup.project.state, p.setup.common.state], ['done', 'needs-rerun']);
        assert.deepEqual(p.setup.common.reasons, [{ code: 'environmentAdded', message: 'The environment staging has no vault yet.' }]);
        assert.deepEqual(p.targets.map((t) => [t.target, t.area, t.state, t.stale]), [['compose', 'deployment', 'ready', false], ['play', 'publishing', 'invalid', false]]);
        const compose = p.targets[0];
        assert.deepEqual(compose.dependsOn, ['app-image', 'web-image', 'bigbeast']);
        assert.deepEqual(compose.last, { run: '20270203-141055-compose', action: 'run-release', outcome: 'succeeded', ended: '2027-02-03T14:12:40+01:00', environment: 'integration', version: '1.4.0' });
        const release = compose.actions.find((a) => a.id === 'run-release')!;
        assert.deepEqual([release.environments, release.releases, release.confirmPlan, release.start?.process], [['integration', 'production'], ['1.4.0', '1.3.2'], true, 'deploy_run_compose-deployment']);
        assert.deepEqual(compose.actions.find((a) => a.id === 'open-configuration')!.open, { file: 'tom_ai/core/tom_core_samples/advanced_deploy/deploy/targets/compose.yaml' });
        assert.deepEqual(p.targets[1].reasons, [{ code: 'referenceMissing', message: 'secret:tsm:publisher-publishing/play#service_account is not in the store.', field: 'secrets.service_account' }]);
        // eslint-disable-next-line @typescript-eslint/naming-convention -- a chat variable's name
        assert.deepEqual(p.targets[1].actions.find((a) => a.id === 'rotate-credentials')!.start?.variables, { 'deploy-setup-scope': 'credentials' });
        assert.deepEqual(p.environments[0].units[0], { unit: 'app', version: '1.4.0', release: '1.4.0', at: '2027-02-03T14:12:40+01:00', by: 'agent_software_engineer', health: 'unknown', drift: [] });
        assert.deepEqual(p.releases[0], { version: '1.4.0', created: '2027-02-03T13:58:10+01:00', tag: 'advanced_sample-v1.4.0', deployedTo: ['integration'], publishedTo: [] });
        // A release naming its manifest, and a development deployment (no release), read as they are.
        const more = deployStatusFixture('q1') as Json;
        more.products[0].releases[0].manifest = '_ai/quests/q1/deploy/advanced_sample/state/releases/1.4.0.yaml';
        more.products[0].environments[0].units.push({ unit: 'auth', version: '1.4.0-dev', at: '2027-02-02T09:00:00+01:00', by: 'user', health: 'healthy', drift: ['jwt_signing_key'] });
        const readMore = parseDeployStatus(more);
        assert.deepEqual(readMore.problems, []);
        assert.equal(readMore.status!.products[0].releases[0].manifest, '_ai/quests/q1/deploy/advanced_sample/state/releases/1.4.0.yaml');
        assert.deepEqual(readMore.status!.products[0].environments[0].units[1], { unit: 'auth', version: '1.4.0-dev', at: '2027-02-02T09:00:00+01:00', by: 'user', health: 'healthy', drift: ['jwt_signing_key'] });
        assert.deepEqual(p.actions.map((a) => a.id), ['create-release', 'release-pipeline']);
    });

    test('DSP-2: the fixture is model.md § 11.2\'s example', (t) => {
        if (!fs.existsSync(MODEL_MD)) { t.skip(`no tom_deploy checkout at ${MODEL_MD}`); return; }
        const md = fs.readFileSync(MODEL_MD, 'utf8');
        const section = md.slice(md.indexOf('### 11.2 The status answer'), md.indexOf('### 11.3 Values'));
        const example = /```json\n([\s\S]*?)\n```/.exec(section);
        assert.ok(example, 'model.md § 11.2 holds a JSON example');
        assert.deepEqual(deployStatusFixture(), JSON.parse(example![1]), 'the fixture follows the document: update utils/deployStatusFixture.ts');
        const mine = deployStatusFixture('q9') as Json;
        assert.equal(mine.quest, 'q9');
        assert.equal(mine.products[0].targets[0].actions[0].start.quest, 'q9', 'every start names the quest');
    });

    test('DSP-3: problems, refusals and deploykit\'s error', () => {
        const answer = deployStatusFixture() as Json;
        answer.products[0].targets[0].state = 'exploded';
        delete answer.products[0].targets[1].kind;
        answer.products[0].targets[1].actions.push({ id: 'nothing', label: 'Nothing' });
        answer.products[0].environments = 'all';
        const parsed = parseDeployStatus(JSON.stringify(answer));
        assert.ok(parsed.status, 'what can be read is read');
        assert.deepEqual(parsed.problems, [
            'products[0].targets[0].state: "exploded" is none of running, not-set-up, invalid, ready',
            'products[0].targets[1].kind: required',
            'products[0].targets[1].actions[2]: an action starts a process (start) or opens a file (open)',
            'products[0].environments: a list',
        ]);
        assert.equal(parsed.status!.products[0].targets[0].state, 'invalid', 'an unknown state reads as invalid: nothing runs on it');
        assert.match(parseDeployStatus({ formatVersion: 2, products: [] }).problems[0], /formatVersion 2 is newer than this view reads \(1\)/);
        assert.equal(parseDeployStatus({ formatVersion: 2, products: [] }).status, undefined);
        assert.deepEqual(parseDeployStatus('Usage: deploykit <command>').problems.length, 1);
        assert.match(parseDeployStatus('Usage: deploykit <command>').problems[0], /no JSON/);
        assert.deepEqual(parseDeployStatus({ products: [] }).problems, ['formatVersion: required']);
        assert.deepEqual(parseDeployStatus({ formatVersion: 1 }).problems, ['products: required (a list)']);
        const failed = parseDeployStatus({ formatVersion: 1, error: { code: 'unknownQuest', message: 'No quest q9.' } });
        assert.deepEqual([failed.error, failed.status], [{ code: 'unknownQuest', message: 'No quest q9.' }, undefined]);
    });

    test('DSP-4: the filters', () => {
        const s = wide();
        const options = deployFilterOptions(s);
        assert.deepEqual(options, {
            products: [{ id: 'advanced_sample', title: 'Tom Core advanced sample' }, { id: 'tsm_relay', title: 'TSM relay' }],
            environments: ['dev-mbp', 'integration', 'production'], kinds: ['compose-deployment', 'docker-image', 'google-play'],
        });
        assert.deepEqual(targetEnvironments(s.products[0].targets[0]).sort(), ['dev-mbp', 'integration', 'production']);
        // No filter: every product, the targets by area in the areas' order.
        const all = filterDeployStatus(s, {});
        assert.deepEqual(all.map((p) => p.product), ['advanced_sample', 'tsm_relay']);
        assert.deepEqual(all[0].groups.map((g) => [g.area, g.targets.map((t) => t.target)]), [['packaging', ['app-image']], ['deployment', ['compose']], ['publishing', ['play']]]);
        assert.equal(all[0].hiddenTargets, 0);
        // The product filter.
        assert.deepEqual(filterDeployStatus(s, { product: 'tsm_relay' }).map((p) => p.product), ['tsm_relay']);
        // The kind filter: the targets of that kind; the setup stays.
        const kind = filterDeployStatus(s, { kind: 'google-play' })[0];
        assert.deepEqual(kind.groups.map((g) => g.targets.map((t) => t.target)), [['play']]);
        assert.equal(kind.hiddenTargets, 2);
        assert.equal(kind.setup.common.state, 'needs-rerun', 'the setup is always shown');
        // The environment filter: targets about it, and its deployments.
        const prod = filterDeployStatus(s, { environment: 'production' });
        assert.deepEqual(prod[0].groups.map((g) => g.targets.map((t) => t.target)), [['compose']], 'compose may run into production; the image and Play say nothing of it');
        assert.deepEqual(prod[0].environments, [], 'advanced_sample deployed nothing to production');
        assert.deepEqual(prod[1].environments.map((e) => e.environment), ['production']);
        const integration = filterDeployStatus(s, { environment: 'integration' })[0];
        assert.deepEqual(integration.environments.map((e) => e.environment), ['integration']);
        // Filters that name nothing of the answer are dropped.
        assert.deepEqual(validDeployFilters({ product: 'gone', environment: 'integration', kind: 'nothing' }, options), { environment: 'integration' });
    });

    test('DSP-5: actions and plans', (t) => {
        const s = fixture();
        const p = s.products[0];
        assert.equal(findDeployAction(s, { product: 'advanced_sample', scope: 'project', action: 'setup-project' })?.start?.process, 'deploy_project_setup');
        assert.equal(findDeployAction(s, { product: 'advanced_sample', scope: 'common', action: 'setup-common' })?.start?.process, 'deploy_common_setup');
        assert.equal(findDeployAction(s, { product: 'advanced_sample', scope: 'product', action: 'create-release' })?.start?.process, 'deploy_release');
        assert.equal(findDeployAction(s, { product: 'advanced_sample', scope: 'target', target: 'compose', action: 'rollback' })?.label, 'Rollback');
        for (const ref of [
            { product: 'advanced_sample', scope: 'target' as const, target: 'play', action: 'run-release' },
            { product: 'advanced_sample', scope: 'project' as const, action: 'setup-common' },
            { product: 'advanced_sample', scope: 'target' as const, target: 'gone', action: 'reconfigure' },
            { product: 'gone', scope: 'product' as const, action: 'create-release' },
        ]) { assert.equal(findDeployAction(s, ref), undefined, JSON.stringify(ref)); }
        assert.equal(findDeployAction(undefined, { product: 'advanced_sample', scope: 'product', action: 'create-release' }), undefined);
        const rotate = findDeployAction(s, { product: 'advanced_sample', scope: 'target', target: 'play', action: 'rotate-credentials' })!;
        /* eslint-disable @typescript-eslint/naming-convention -- the chat variables' names */
        assert.deepEqual(deployActionVariables(rotate, {}), { 'deploy-setup-scope': 'credentials', 'deploy-action': 'rotate-credentials' });
        assert.deepEqual(deployActionVariables(p.targets[0].actions[1], { environment: 'integration', release: '1.4.0' }), { 'deploy-action': 'run-release', 'deploy-environment': 'integration', 'deploy-release': '1.4.0' });
        /* eslint-enable @typescript-eslint/naming-convention */
        assert.deepEqual(actionTodos(p.targets[0].actions), ['advanced_sample_compose']);
        assert.deepEqual(actionTodos([...p.actions, ...p.setup.project.actions]), ['advanced_sample_setup']);
        // The plan answer.
        const plan = { formatVersion: 1, product: 'advanced_sample', target: 'compose', action: 'run-release', environment: 'integration', release: '1.4.0', allowed: true, reasons: [],
            steps: [{ target: 'app-image', action: 'run-release', why: 'stale', detail: 'the image of release 1.4.0 is not built yet' }, { target: 'compose', action: 'run-release', why: 'requested', detail: 'backup, pull-images, readiness-switch' }],
            confirmations: [{ id: 'backup', text: 'A backup of app-db is taken before the deployment (about 2 minutes).' }] };
        const read = parseDeployPlan(JSON.stringify(plan));
        assert.deepEqual(read.problems, []);
        assert.deepEqual([read.plan?.allowed, read.plan?.steps.length, read.plan?.confirmations[0].id], [true, 2, 'backup']);
        assert.equal(deployPlanText(read.plan!), '1. app-image — run-release (stale): the image of release 1.4.0 is not built yet\n2. compose — run-release: backup, pull-images, readiness-switch\n\n• A backup of app-db is taken before the deployment (about 2 minutes).');
        const refused = parseDeployPlan({ ...plan, allowed: false, steps: [], confirmations: [], reasons: [{ code: 'releaseMissing', message: 'No release 9.9.9.' }] });
        assert.deepEqual([refused.plan?.allowed, refused.plan?.reasons], [false, [{ code: 'releaseMissing', message: 'No release 9.9.9.' }]]);
        assert.deepEqual(parseDeployPlan({ formatVersion: 1, error: { code: 'unknownTarget', message: 'No target x.' } }).error, { code: 'unknownTarget', message: 'No target x.' });
        // A product's plan (model.md § 11.4: release-pipeline, no --target) answers target null.
        const productPlan = parseDeployPlan({ ...plan, target: null, action: 'release-pipeline' });
        assert.deepEqual([productPlan.problems, productPlan.plan?.target], [[], '']);
        assert.deepEqual(parseDeployPlan({ formatVersion: 1, product: 'p' }).problems, ['allowed: required (true or false)']);
        assert.match(parseDeployPlan({ formatVersion: 3, allowed: true }).problems[0], /newer than this view reads/);
        // model.md's own example reads the same.
        if (!fs.existsSync(MODEL_MD)) { t.diagnostic(`no tom_deploy checkout at ${MODEL_MD}`); return; }
        const md = fs.readFileSync(MODEL_MD, 'utf8');
        const section = md.slice(md.indexOf('### 11.4 The plan answer'), md.indexOf('### 11.5'));
        const example = /```json\n([\s\S]*?)\n```/.exec(section);
        assert.ok(example, 'model.md § 11.4 holds a JSON example');
        const fromDoc = parseDeployPlan(example![1]);
        assert.deepEqual(fromDoc.problems, []);
        assert.deepEqual(fromDoc.plan, read.plan, 'the plan above is the example of model.md');
    });
});
