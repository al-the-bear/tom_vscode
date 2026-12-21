/**
 * The release start and the dependency double check as commands (release_cycles 10_rcy12) — the views' entry points:
 *
 * - `tomAi.startRelease` (`@T: Start Release…`): *Start release…* on a product in RELEASES, in the PRODUCT view and in
 *   PRODUCT MANAGEMENT (a product: asks the kind, the version — the proposal from the last released one — and the base,
 *   then starts), RELEASE PLANNING's *Start release* (`{release}`: a planned release, its kind from its `PRM`), and the
 *   issue views' *Start emergency release* (`{product, kind: 'emergency', fromView: true}`: confirmed there, no
 *   dialog). It runs tomAi_startRelease as your own action from a view (the window selects the new release) and
 *   answers the tool's result (`{ok: true, release}` or `{ok: false, code, error}`).
 * - `tomAi.releases.checkDependencies`: *Check dependencies* on a release in RELEASES and the DEPENDENCIES view's button;
 *   runs tomAi_checkDependencies and says how many findings it has.
 *
 * {@link ReleaseStartCommand} is the logic with injected dialogs (tested in `tools/__tests__/release-tools.test.ts`).
 */

import * as vscode from 'vscode';

import { lineOf, proposeBase, proposeVersion, START_KINDS, type StartRelease, type StartReleaseInput } from '../services/releaseStart';
import { CHECK_DEPENDENCIES_COMMAND } from './releaseSidebarViews-handler';

export const START_RELEASE_COMMAND = 'tomAi.startRelease';
export { CHECK_DEPENDENCIES_COMMAND };

/** What a command argument asks for: a product (and maybe the kind and more), or a planned release. */
export interface StartArgs {
    product?: string;
    /** A planned release `<product>@<version>` (RELEASE PLANNING). */
    release?: string;
    kind?: string;
    version?: string;
    base?: string;
    changeSet?: string;
    /** Confirmed in the view already (the issue views): no dialog. */
    confirmed: boolean;
}

/** The command's argument read: a product ref string, `{product, …}`, `{release}`, or a RELEASES row (`productRef`). */
export function startArgsOf(arg: unknown): StartArgs {
    if (typeof arg === 'string') { return { product: arg, confirmed: false }; }
    const o = arg && typeof arg === 'object' ? arg as Record<string, unknown> : {};
    const s = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const product = s(o.productRef) ?? s(o.product);
    const release = s(o.release) ?? (o.kind === undefined && o.release && typeof o.release === 'object' ? s((o.release as { ref?: unknown }).ref) : undefined);
    return {
        ...(product ? { product } : {}), ...(release ? { release } : {}),
        ...(s(o.kind) ? { kind: s(o.kind) } : {}), ...(s(o.version) ? { version: s(o.version) } : {}), ...(s(o.base) ? { base: s(o.base) } : {}),
        ...(s(o.changeSet) ? { changeSet: s(o.changeSet) } : {}),
        confirmed: o.fromView === true && !!s(o.kind),
    };
}

export interface ReleaseStartCommandDeps {
    windowQuest(): string;
    /** The product's releases (its folders). */
    releases(productRef: string): StartRelease[];
    pickKind(product: string): Promise<string | undefined>;
    inputVersion(product: string, kind: string, proposal: string | undefined): Promise<string | undefined>;
    pickBase(product: string, released: string[], proposal: string | undefined): Promise<string | undefined>;
    /** tomAi_startRelease as your own action from a view. */
    start(input: StartReleaseInput): Promise<Record<string, unknown>>;
    tell(result: Record<string, unknown>): void;
}

const cancelled = { ok: false, code: 'cancelled', error: 'The release start was cancelled.' };

/** The command `tomAi.startRelease` (see the module comment). */
export class ReleaseStartCommand {
    constructor(private readonly deps: ReleaseStartCommandDeps) {}

    async run(arg: unknown): Promise<Record<string, unknown>> {
        const a = startArgsOf(arg);
        let product = a.product;
        let version = a.version;
        if (!product && a.release) {
            const at = a.release.indexOf('@');
            product = `${a.release.slice(0, at)}@${this.deps.windowQuest()}`;
            version = version ?? a.release.slice(at + 1);
        }
        if (!product) { return { ok: false, code: 'usageError', error: 'Name the product (or the planned release) to start.' }; }
        if (!product.includes('@')) { product = `${product}@${this.deps.windowQuest()}`; }
        const releases = this.deps.releases(product);
        const planned = version ? releases.find((r) => r.version === version) : undefined;
        let kind = a.kind ?? planned?.kind;
        let base = a.base;
        if (!a.confirmed) {
            if (!kind) { kind = await this.deps.pickKind(product); }
            if (!kind) { return cancelled; }
            if (!version) {
                version = await this.deps.inputVersion(product, kind, proposeVersion(kind, releases.filter((r) => r.status === 'released').map((r) => r.version)));
                if (!version) { return cancelled; }
            }
            if (kind !== 'initial' && !base && !planned?.base) {
                const released = releases.filter((r) => r.status === 'released').map((r) => r.version);
                base = await this.deps.pickBase(product, released, proposeBase(releases, version, lineOf(version)));
                if (!base) { return cancelled; }
            }
        }
        const result = await this.deps.start({
            product, ...(kind ? { kind } : {}), ...(version ? { version } : {}), ...(base ? { base } : {}),
            ...(a.changeSet ? { changeSet: a.changeSet } : {}), fromView: true,
        });
        this.deps.tell(result);
        return result;
    }
}

/** The release a `tomAi.releases.checkDependencies` argument names: a string or a RELEASES row (`release.ref`). */
export function releaseOfArg(arg: unknown): string | undefined {
    if (typeof arg === 'string') { return arg.trim() || undefined; }
    const o = arg && typeof arg === 'object' ? arg as { release?: unknown } : {};
    if (typeof o.release === 'string') { return o.release; }
    const ref = o.release && typeof o.release === 'object' ? (o.release as { ref?: unknown }).ref : undefined;
    return typeof ref === 'string' ? ref : undefined;
}

/** Register both commands (activation). */
export function registerReleaseStart(context: vscode.ExtensionContext): void {
    /* eslint-disable @typescript-eslint/no-require-imports -- the window's modules load on use */
    const tools = (): typeof import('../tools/release-tools') => require('../tools/release-tools') as typeof import('../tools/release-tools');
    const userAction = async (fn: () => Promise<string>): Promise<Record<string, unknown>> => {
        const { runWithToolContext } = require('../services/tool-execution-context') as typeof import('../services/tool-execution-context');
        return JSON.parse(await runWithToolContext({ source: 'user' }, fn)) as Record<string, unknown>;
    };
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    /* eslint-enable @typescript-eslint/no-require-imports */
    const command = new ReleaseStartCommand({
        windowQuest: () => WsPaths.getWorkspaceQuestId() || 'default',
        releases: (productRef) => {
            const p = tools().liveReleaseStartPorts().product(productRef);
            return p.ok && p.product.folder ? tools().releasesOfFolder(`${p.product.folder}/releases`, p.product.product) : [];
        },
        pickKind: async (product) => (await vscode.window.showQuickPick([...START_KINDS].map((k) => ({ label: k })), { title: `Start a release of ${product}: which kind?` }))?.label,
        inputVersion: (product, kind, proposal) => Promise.resolve(vscode.window.showInputBox({
            title: `Start a ${kind} release of ${product}: its version`, value: proposal ?? '', validateInput: (v) => (/^\d+\.\d+\.\d+$/.test(v.trim()) ? undefined : 'x.y.z'),
        })).then((v) => v?.trim() || undefined),
        pickBase: async (product, released, proposal) => {
            if (!released.length) { return undefined; }
            const items = [...released].reverse().map((v) => ({ label: v, description: v === proposal ? 'proposed' : '' }));
            if (proposal) { items.sort((x, y) => (x.label === proposal ? -1 : y.label === proposal ? 1 : 0)); }
            return (await vscode.window.showQuickPick(items, { title: `Start a release of ${product}: its base release` }))?.label;
        },
        start: (input) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Starting ${input.product}…` },
            () => userAction(() => tools().startReleaseImpl(tools().liveReleaseStartPorts(), input, tools().liveStartCaller(true))))),
        tell: (r) => {
            if (r.ok) { void vscode.window.showInformationMessage(`Started ${String(r.release)}: its release todo ${String(r.releaseTodo)} in the lane ${String(r.lane)}.`); }
            else if (r.code !== 'cancelled') { void vscode.window.showWarningMessage(`The release was not started (${String(r.code)}): ${String(r.error)}`); }
        },
    });
    context.subscriptions.push(
        vscode.commands.registerCommand(START_RELEASE_COMMAND, (arg?: unknown) => command.run(arg)),
        vscode.commands.registerCommand(CHECK_DEPENDENCIES_COMMAND, async (arg?: unknown) => {
            const release = releaseOfArg(arg);
            if (!release) { return; }
            const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Checking the dependencies of ${release}…` },
                () => userAction(() => tools().CHECK_DEPENDENCIES_TOOL.execute({ release }) as Promise<string>));
            if (!r.ok) { void vscode.window.showWarningMessage(`The dependency check of ${release} did not run (${String(r.code)}): ${String(r.error)}`); return; }
            void vscode.window.showInformationMessage(`${release}: ${r.clean ? 'no dependency finding' : `${String(r.findingCount)} dependency finding(s)`} (results/dep-check.json).`);
        }),
    );
}
