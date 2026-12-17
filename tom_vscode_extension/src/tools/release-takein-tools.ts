/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * Taking another line's release in, and replaying it (release_cycles 08a_rcy6): `tomAi_takeIn` wraps
 * `tomspecs :spec-take-in`, `tomAi_replay` wraps `tomspecs :spec-replay` (and `--owe`), each with `--json` and the
 * command's own staged write. Releases by name (`<product>@<version>`), folders by the convention
 * `<product folder>/releases/<version>/` (tools/spec-release-tools.ts `resolveRelease`).
 *
 * - **tomAi_takeIn {release, from}:** the release in work takes in the other line's released release: the common base
 *   (the first release both `PRM`s' `base` chains reach), the impact set when the release has one, and the release's
 *   phase from its release todo's process position (`--phase`); past Phase 3 refused, naming tomAi_replay. Answers the
 *   command's result (marks, conflicts `X-<n>` — decided with tomAi_specDecideConflicts —, checks, overlap) and the
 *   overlap report written to `impact/take_in_<from version>.md`.
 * - **tomAi_replay {items, onto, select?, owe?}:** `owe` with `onto` a release in work records the owed replay;
 *   otherwise the next free patch version on `onto`'s line gets the replay, and each replayed item a todo in the new
 *   release's change-set group (services/releaseCandidates.ts `fileReplayedItem`), named in the `PRM` (`todo`) and by
 *   the todo (`change_item`). The patch release's run is the release start's (tomAi_startRelease).
 * - Both write a `PRM` and documents: in a release's lane (`rel-…`, the take-in subprocess, R4) they write; elsewhere
 *   each call is an ask you confirm.
 */

import * as fs from 'fs';
import * as path from 'path';

import type { SharedToolDefinition } from './shared-tool-registry';
import { ReleaseInputError, liveReleaseDeps, resolveRelease, type ResolvedRelease, type SpecReleaseDeps } from './spec-release-tools';
import { readSpecJsonRun, runSpecRelease, type SpecReleaseCommand } from '../services/spec-checks';
import { fileReplayedItem, type CandidatePorts } from '../services/releaseCandidates';
import { phaseNumber } from '../services/releaseEvents';

export { phaseNumber };

export interface TakeInDeps extends SpecReleaseDeps {
    /** The phase id the release's release todo is at (`phase3`, `phaser`, …), undefined before it starts. */
    releasePhase(quest: string, release: string): string | undefined;
    /** The candidates write path (the replayed items' todos). */
    candidates?: CandidatePorts;
    /** Set a form field of a document (the replayed items' `todo` in the new `PRM`). */
    setFormField?(file: string, formPath: string, field: string, value: string): Promise<{ ok: boolean; error?: string }>;
    /** Whether the call runs in a release's lane (no ask). */
    inReleaseLane?(): boolean;
    /** The ask outside a release's lane. */
    confirmWrite?(summary: string): Promise<boolean>;
}

const json = (x: unknown): string => JSON.stringify(x);

/** The versions of `r`'s `base` chain, `r` itself first. */
function baseChain(deps: SpecReleaseDeps, r: ResolvedRelease): string[] {
    const chain = [r.version];
    let base = r.facts.base;
    while (base && !chain.includes(base)) {
        chain.push(base);
        try { base = resolveRelease(deps, `${r.product}@${base}`).facts.base; } catch { break; }
    }
    return chain;
}

/** The first release both chains reach (the common base), or undefined. */
export function commonBase(deps: SpecReleaseDeps, a: ResolvedRelease, b: ResolvedRelease): string | undefined {
    const other = new Set(baseChain(deps, b));
    return baseChain(deps, a).slice(1).find((v) => other.has(v));
}

async function run(deps: SpecReleaseDeps, command: SpecReleaseCommand, args: string[], cwd: string) {
    const runner = deps.runRelease ?? ((c: SpecReleaseCommand, a: string[], d: string) => runSpecRelease(c, a, { cwd: d }));
    return readSpecJsonRun(command, await runner(command, [...args, '--json'], cwd));
}

function failed(e: unknown): string {
    if (e instanceof ReleaseInputError) { return json({ ok: false, code: e.code, error: e.message, ...e.extra }); }
    return json({ ok: false, code: 'failed', error: (e as Error).message });
}

async function asked(deps: TakeInDeps, summary: string): Promise<string | undefined> {
    if (deps.inReleaseLane?.() || !deps.confirmWrite) { return undefined; }
    return (await deps.confirmWrite(summary)) ? undefined : json({ ok: false, code: 'declined', error: `Not written: you declined (${summary}).` });
}

/** The command's answer: its JSON, or its refusal. */
function answer(r: ReturnType<typeof readSpecJsonRun>, extra: Record<string, unknown>): Record<string, unknown> {
    if ((r.outcome === 'clean' || r.outcome === 'findings') && r.json) { return { ok: true, outcome: r.outcome, ...extra, result: r.json }; }
    if (r.outcome === 'refused') {
        const refused = r.refused as { code?: string; message?: string } | undefined;
        return { ok: false, code: refused?.code ?? 'refused', error: refused?.message ?? 'refused', refusal: r.refused };
    }
    return { ok: false, code: r.outcome, error: r.stderr.join('\n') || `the command ended ${r.outcome}` };
}

export interface TakeInInput {
    release: string;
    from: string;
    dryRun?: boolean;
}

export async function takeInImpl(deps: TakeInDeps, input: TakeInInput): Promise<string> {
    try {
        const r = resolveRelease(deps, input.release ?? '');
        const f = resolveRelease(deps, input.from ?? '');
        if (f.product !== r.product) { throw new ReleaseInputError('productMismatch', `${input.from} is a release of ${f.product}, not of ${r.product}.`); }
        if (r.facts.status === 'released' || r.facts.status === 'withdrawn') { throw new ReleaseInputError('releaseClosed', `${input.release} is ${r.facts.status}: only a release in work takes in.`); }
        if (f.facts.status !== 'released') { throw new ReleaseInputError('notReleased', `${input.from} is ${f.facts.status ?? 'not released'}: only a released release is taken in.`); }
        const phaseId = deps.releasePhase(r.quest, `${r.product}@${r.version}`);
        const phase = phaseNumber(phaseId);
        if (phase > 3) {
            throw new ReleaseInputError('pastPhase3', `${input.release} is past Phase 3 (${phaseId}): a take-in is refused there; replay ${input.from} as a patch release, or record the owed replay (tomAi_replay with owe).`, { phase: phaseId });
        }
        const base = commonBase(deps, r, f);
        if (!base) { throw new ReleaseInputError('noCommonBase', `${input.release} and ${input.from} have no common base release in their base chains.`); }
        const no = await asked(deps, `take ${input.from} into ${input.release}`);
        if (no) { return no; }
        const impact = path.join(r.folder, 'impact', 'impact_set.yaml');
        const report = path.join(r.folder, 'impact', `take_in_${f.version}.md`);
        fs.mkdirSync(path.dirname(report), { recursive: true });
        const args = ['--release', r.folder, '--from', f.folder, '--base', path.join(r.releasesDir, base),
            ...(fs.existsSync(impact) ? ['--impact', impact] : []), '--phase', String(phase), '--releases', r.releasesDir, '--report', report,
            ...(input.dryRun ? ['--dry-run'] : [])];
        const result = await run(deps, 'take-in', args, r.specRoot);
        return json(answer(result, { release: `${r.product}@${r.version}`, from: `${f.product}@${f.version}`, base: `${r.product}@${base}`, phase: phaseId ?? null, ...(fs.existsSync(report) ? { report } : {}) }));
    } catch (e) {
        return failed(e);
    }
}

export interface ReplayInput {
    items: string;
    onto: string;
    select?: string[] | string;
    owe?: boolean;
    dryRun?: boolean;
}

/** The next free patch version after `version` among the release folders (`releasesDir`). */
export function nextPatchVersion(version: string, releasesDir: string): string {
    const [major, minor, patch] = version.split('.').map(Number);
    let n = patch + 1;
    while (fs.existsSync(path.join(releasesDir, `${major}.${minor}.${n}`))) { n++; }
    return `${major}.${minor}.${n}`;
}

export async function replayImpl(deps: TakeInDeps, input: ReplayInput): Promise<string> {
    try {
        const items = resolveRelease(deps, input.items ?? '');
        const onto = resolveRelease(deps, input.onto ?? '');
        if (items.product !== onto.product) { throw new ReleaseInputError('productMismatch', `${input.onto} is a release of ${onto.product}, not of ${items.product}.`); }
        if (items.facts.status !== 'released') { throw new ReleaseInputError('notReleased', `${input.items} is ${items.facts.status ?? 'not released'}: only a released release is replayed.`); }
        const select = Array.isArray(input.select) ? input.select : input.select ? input.select.split(',').map((s) => s.trim()).filter(Boolean) : [];
        if (input.owe) {
            if (onto.facts.status === 'released' || onto.facts.status === 'withdrawn' || onto.facts.status === 'planned') {
                throw new ReleaseInputError('notInWork', `${input.onto} is ${onto.facts.status}: an owed replay is recorded in a release in work.`);
            }
            const no = await asked(deps, `record in ${input.onto} that it owes a replay of ${input.items}`);
            if (no) { return no; }
            const r = await run(deps, 'replay', ['--owe', '--items', items.folder, '--release', onto.folder, ...(input.dryRun ? ['--dry-run'] : [])], onto.specRoot);
            return json(answer(r, { owed: true, items: `${items.product}@${items.version}`, release: `${onto.product}@${onto.version}` }));
        }
        if (onto.facts.status !== 'released') { throw new ReleaseInputError('notReleased', `${input.onto} is ${onto.facts.status ?? 'not released'}: a replay is set up on a released release (or recorded as owed with owe).`); }
        const version = nextPatchVersion(onto.version, onto.releasesDir);
        const to = path.join(onto.releasesDir, version);
        const no = await asked(deps, `replay ${input.items} onto ${input.onto} as ${onto.product}@${version}`);
        if (no) { return no; }
        const r = await run(deps, 'replay', ['--items', items.folder, '--onto', onto.folder, '--to', to, '--version', version, '--releases', onto.releasesDir,
            ...(select.length ? ['--select', select.join(',')] : []), ...(input.dryRun ? ['--dry-run'] : [])], onto.specRoot);
        const base = answer(r, { release: `${onto.product}@${version}`, items: `${items.product}@${items.version}`, onto: `${onto.product}@${onto.version}` });
        if (!base.ok || input.dryRun) { return json(base); }
        // Each replayed item: its todo in the new release's change set, named in the PRM and by the todo.
        const replayed = ((base.result as { items?: Array<{ item: string; replaces?: string; title?: string | null; category?: string | null }> }).items ?? []);
        const filed: Array<Record<string, unknown>> = [];
        const release = `${onto.product}@${version}`;
        const prm = fs.existsSync(to) ? fs.readdirSync(to).find((n) => n.endsWith('.prm.tomspecs.yaml')) : undefined;
        const paths = prm ? itemPaths(deps, path.join(to, prm)) : new Map<string, string>();
        for (const it of replayed) {
            if (!deps.candidates) { filed.push({ item: it.item, error: 'no candidates write path' }); continue; }
            const t = fileReplayedItem(deps.candidates, { release, item: it.item, title: it.title ?? it.item, ...(it.category ? { category: letterOf(it.category) } : {}), ...(it.replaces ? { replaces: it.replaces } : {}) });
            if (!t.ok) { filed.push({ item: it.item, error: t.error }); continue; }
            const todo = `${t.quest}/${t.id}`;
            const itemPath = paths.get(it.item);
            const written = itemPath && prm && deps.setFormField ? await deps.setFormField(path.join(to, prm), `${itemPath}/content`, 'todo', todo) : { ok: false, error: 'the PRM item was not found' };
            filed.push({ item: it.item, todo, changeItem: t.changeItem, ...(written.ok ? {} : { prmTodo: written.error ?? 'not written' }) });
        }
        return json({ ...base, todos: filed });
    } catch (e) {
        return failed(e);
    }
}

const LETTERS: Record<string, string> = { aRequest: 'A', bInternal: 'B', cFeature: 'C', dFix: 'D', eCoreIdea: 'E', fDefect: 'F' };
const letterOf = (category: string): string => LETTERS[category] ?? category;

/** The change items' paths of a `PRM` (`CHI-ITEM-<n>` → `PRM/CHI-ITEM-LST-<k>`). */
function itemPaths(deps: SpecReleaseDeps, prmFile: string): Map<string, string> {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the runtime's class
    const { SpecDocument, specReleaseOfPrm } = require('tom_som_typescript_runtime') as typeof import('tom_som_typescript_runtime');
    try {
        const { text } = deps.store.readText(prmFile);
        const rel = specReleaseOfPrm(deps.service.model, SpecDocument.fromYaml(text, deps.service.metaTree('PRM')));
        return new Map((rel?.changeItems ?? []).map((i) => [i.id, i.path]));
    } catch { return new Map(); }
}

// ---------------------------------------------------------------------------
// Live deps and the tools
// ---------------------------------------------------------------------------

/** The phase id the release todo of `release` is at in quest `quest`. */
export function liveReleasePhase(quest: string, release: string): string | undefined {
    const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
    const rel = liveTodoResolver().liveEntries(quest).find((t) => t.entry.group_kind === 'release' && t.entry.release === release);
    const entries = (rel?.entry.processes ?? []) as Array<{ process?: string; position?: unknown }>;
    const entry = entries.find((e) => e.process === 'tom_specs') ?? entries[0];
    const pos = entry?.position as { levels?: Array<{ phase?: string }>; phase?: string } | undefined;
    return pos?.levels?.[0]?.phase ?? pos?.phase;
}

function liveDeps(): TakeInDeps {
    const base = liveReleaseDeps();
    return {
        ...base,
        releasePhase: liveReleasePhase,
        candidates: (require('./releaseCandidatesLive') as typeof import('./releaseCandidatesLive')).liveCandidatePorts(),
        setFormField: async (file, formPath, field, value) => {
            const { specSetFormFieldImpl } = require('./spec-edit-tools') as typeof import('./spec-edit-tools');
            const r = JSON.parse(await specSetFormFieldImpl(base, { file, path: formPath, field, value })) as { ok?: boolean; error?: string };
            return { ok: r.ok === true, ...(r.error ? { error: r.error } : {}) };
        },
        inReleaseLane: () => {
            try {
                // The user's own action (a page's button) writes without the ask.
                if ((require('../services/tool-execution-context') as typeof import('../services/tool-execution-context')).isUserAction()) { return true; }
                return (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole()?.run?.startsWith('rel-') === true;
            } catch { return false; }
        },
        confirmWrite: async (summary) => {
            const vscode = require('vscode') as typeof import('vscode');
            return (await vscode.window.showWarningMessage(`Let the release tool ${summary}?`, { modal: true, detail: 'It writes a PRM and documents. Inside the release\'s own lane (the take-in subprocess, R4) it writes without asking.' }, 'Write it')) === 'Write it';
        },
    };
}

export const TAKE_IN_TOOL: SharedToolDefinition<TakeInInput> = {
    name: 'tomAi_takeIn',
    displayName: 'Take In Release',
    description:
        'Take another line\'s released release (`from`, `<product>@<version>`) into a release in work (`release`) with `tomspecs :spec-take-in`: the common '
        + 'base found by walking both PRMs\' base chains, the impact set `impact/impact_set.yaml` when there is one, the release\'s phase from its release '
        + 'todo\'s process position. Refused past Phase 3 (`pastPhase3`: replay instead, tomAi_replay), and `releaseClosed`, `notReleased`, '
        + '`productMismatch`, `noCommonBase`. Answers the command\'s result — the marks written, the conflicts `X-<n>` (decided with '
        + 'tomAi_specDecideConflicts), the check findings, the overlap — and the overlap report `impact/take_in_<version>.md`. `dryRun` writes nothing. '
        + 'In a release\'s lane it writes; elsewhere it asks you (`declined`).',
    tags: ['release', 'tomspecs', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release', 'from'],
        properties: {
            release: { type: 'string', description: 'The release in work, `<product>@<version>`.' },
            from: { type: 'string', description: 'The other line\'s released release, `<product>@<version>`.' },
            dryRun: { type: 'boolean' },
        },
    },
    execute: async (input) => takeInImpl(liveDeps(), input ?? ({} as TakeInInput)),
};

export const REPLAY_TOOL: SharedToolDefinition<ReplayInput> = {
    name: 'tomAi_replay',
    displayName: 'Replay Release',
    description:
        'Replay another line\'s released release (`items`) with `tomspecs :spec-replay`. `owe: true` with `onto` a release in work: records that it owes the '
        + 'replay (R4 starts it). Otherwise `onto` is a released release: the next free patch version on its line gets the replay (`select` some change '
        + 'items), and each replayed item a todo in the new release\'s change-set group, named in the PRM (`todo`) and by the todo (`change_item`); the '
        + 'items are `proposed`, so the new release\'s planning finalises them, and its run is the release start\'s (tomAi_startRelease). Refused: '
        + '`notReleased`, `notInWork`, `productMismatch` and the command\'s refusals (`alreadyTakenIn`, `nothingToReplay`, …). In a release\'s lane it '
        + 'writes; elsewhere it asks you (`declined`).',
    tags: ['release', 'tomspecs', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['items', 'onto'],
        properties: {
            items: { type: 'string', description: 'The released release whose change items are replayed, `<product>@<version>`.' },
            onto: { type: 'string', description: 'The release the replay goes onto (released), or the release in work that owes it (with owe).' },
            select: { type: 'array', items: { type: 'string' }, description: 'Only these change items (`CHI-ITEM-<n>`).' },
            owe: { type: 'boolean', description: 'Record the owed replay in the release in work `onto`.' },
            dryRun: { type: 'boolean' },
        },
    },
    execute: async (input) => replayImpl(liveDeps(), input ?? ({} as ReplayInput)),
};

export const RELEASE_TAKEIN_TOOLS_LIST = [TAKE_IN_TOOL, REPLAY_TOOL];
