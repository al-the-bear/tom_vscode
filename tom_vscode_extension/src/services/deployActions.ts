/**
 * The DEPLOY AND PUBLISH view's actions (tom_deploy dpvsx3; `tom_deploy/doc/model.md` § 11.3): what happens when the
 * user presses an action deploykit listed.
 *
 * 1. The action is looked up in the status answer the view holds ({@link findDeployAction}); one the answer does not
 *    list is refused — the page's message is never trusted for what to start.
 * 2. `open`: the file is opened (Open configuration, Show log).
 * 3. `start`: the environment is picked when the action lists several (one is taken as it is), the release likewise;
 *    with `confirmPlan` the plan (`deploykit :plan --json`) is shown and the start waits for the user's confirmation
 *    — a plan that is not allowed shows its reasons and starts nothing; then the process item is queued on the run
 *    todo in its hidden lane (`tomAi_addQueueItem` with `process: {id, todo, variables}` and `run`), the chat
 *    variables `deploy-action`, `deploy-environment`, `deploy-release` added.
 *
 * vscode-free: the pickers, the confirmation, the plan call, the file opening and the queue are ports.
 */

import {
    deployActionVariables, deployPlanText, findDeployAction,
    type DeployAction, type DeployActionRef, type DeployPlan, type DeployStatus,
} from '../utils/deployStatus';
import type { DeployPlanRequest } from './deployStatusSource';

/** What the flow needs of the window. */
export interface DeployActionPorts {
    /** Pick one of `items` (undefined: dismissed). */
    pick(title: string, items: readonly string[]): Promise<string | undefined>;
    /** The plan of the action, or why there is none. */
    plan(request: DeployPlanRequest): Promise<{ plan?: DeployPlan; error?: string }>;
    /** Show the plan and ask to start (true: start). */
    confirm(title: string, detail: string): Promise<boolean>;
    /** Open a workspace-relative file. */
    openFile(file: string): Promise<void>;
    /** Queue the process item: `tomAi_addQueueItem`'s answer. */
    queue(item: { quest: string; todo: string; process: string; run: string; variables: Record<string, string> }): Promise<{ ok: boolean; id?: string; error?: string }>;
}

/** What the flow answers: a line for the view, the queued item. Nothing (no message): the user dismissed it. */
export interface DeployActionResult { message?: string; error?: string; itemId?: string }

/** Pick one of `values`: nothing to pick, one taken as it is, several asked. Undefined: dismissed. */
async function pickOne(ports: DeployActionPorts, title: string, values: readonly string[] | undefined): Promise<{ value?: string } | undefined> {
    if (!values || values.length === 0) { return {}; }
    if (values.length === 1) { return { value: values[0] }; }
    const v = await ports.pick(title, values);
    return v === undefined ? undefined : { value: v };
}

/** The label of what is acted on: the target, or the product and its setup. */
function subject(ref: DeployActionRef): string {
    if (ref.scope === 'target') { return `${ref.product} › ${ref.target}`; }
    if (ref.scope === 'product') { return ref.product; }
    return `${ref.product} › ${ref.scope} setup`;
}

/** Run the action `ref` of `status` in `quest` (see the file's head). */
export async function runDeployAction(o: { quest: string; status: DeployStatus | undefined; ref: DeployActionRef }, ports: DeployActionPorts): Promise<DeployActionResult> {
    const action: DeployAction | undefined = findDeployAction(o.status, o.ref);
    if (!action) { return { error: `deploykit does not offer "${o.ref.action}" for ${subject(o.ref)} now: read the status again.` }; }
    const what = `${action.label} — ${subject(o.ref)}`;
    if (action.open) {
        await ports.openFile(action.open.file);
        return {};
    }
    const start = action.start;
    if (!start) { return { error: `${what}: the action starts nothing and opens nothing.` }; }
    if (start.quest !== o.quest) { return { error: `${what}: it starts in the quest ${start.quest}, this window's quest is ${o.quest}.` }; }
    const environment = await pickOne(ports, `${what}: into which environment?`, action.environments);
    if (!environment) { return {}; }
    const release = await pickOne(ports, `${what}: which release?`, action.releases);
    if (!release) { return {}; }
    if (action.confirmPlan) {
        // The plan names the target the action belongs to; a product action plans on the product's own (no target).
        const planned = await ports.plan({
            quest: o.quest, product: o.ref.product, target: o.ref.target ?? '', action: action.id,
            ...(environment.value ? { environment: environment.value } : {}), ...(release.value ? { release: release.value } : {}),
        });
        if (planned.error || !planned.plan) { return { error: `${what}: ${planned.error ?? 'no plan'}` }; }
        if (!planned.plan.allowed) {
            return { error: `${what} is not allowed now: ${planned.plan.reasons.map((r) => r.message || r.code).join('; ') || 'deploykit gave no reason'}` };
        }
        const into = [environment.value && `into ${environment.value}`, release.value && `release ${release.value}`].filter(Boolean).join(', ');
        if (!(await ports.confirm(`${what}${into ? ` (${into})` : ''}: start it?`, deployPlanText(planned.plan)))) { return {}; }
    }
    const queued = await ports.queue({
        quest: start.quest, todo: start.todo, process: start.process, run: start.run,
        variables: deployActionVariables(action, { ...(environment.value ? { environment: environment.value } : {}), ...(release.value ? { release: release.value } : {}) }),
    });
    if (!queued.ok) { return { error: `${what} was not started: ${queued.error ?? 'the queue refused it'}` }; }
    return { message: `${what}: started (${start.process} on ${start.todo} in ${start.run}).`, ...(queued.id ? { itemId: queued.id } : {}) };
}
