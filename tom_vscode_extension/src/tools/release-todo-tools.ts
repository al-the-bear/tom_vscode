/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The release-todo tools (collab_execution 08_cex7; the writer: services/releaseTodoWriter.ts):
 * `tomAi_createReleaseTodo`, `tomAi_updateReleaseTodo` (the re-planning tool) and `tomAi_getReleaseState` (the
 * release-todo part of the release state), with their live ports.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { ReleaseModel } from '../utils/releaseView';
import type { SharedToolDefinition } from './shared-tool-registry';
import {
    createReleaseTodo, getReleaseState, updateReleaseTodo, type CreateReleaseTodoInput, type ReleaseStateInput, type ReleaseTodoChange,
    type ReleaseTodoWriterPorts, type WriterCaller,
} from '../services/releaseTodoWriter';
import type { PlanLookup } from '../utils/releaseTodoPlan';
import type { TodoJson } from '../managers/questTodoManager';

/** The live plan lookup: every quest's todo files through the resolver (a deleted record marked), the placements, the processes. */
export function livePlanLookup(): PlanLookup {
    const { liveTodoSource } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
    const { TodoResolver } = require('../utils/todoResolver') as typeof import('../utils/todoResolver');
    const source = liveTodoSource();
    const resolver = new TodoResolver(source);
    return {
        record: (quest, id) => {
            const r = resolver.resolve(quest, id).record;
            return r ? { quest: r.quest, id: String(r.entry.id), entry: r.entry, ...(r.sibling === 'deleted' ? { deleted: true } : {}) } : undefined;
        },
        quests: () => source.quests(),
        liveRecords: (quest) => resolver.liveEntries(quest).filter((t) => typeof t.entry.ref !== 'string').map((t) => ({ quest: t.quest, id: String(t.entry.id), entry: t.entry })),
        placements: (quest) => (require('../services/partnerPlacementsLive') as typeof import('../services/partnerPlacementsLive')).readPartnerPlacements(quest),
        processPhases: (process) => {
            const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
            const { ProcessRepository } = require('../utils/processRepository') as typeof import('../utils/processRepository');
            const processes = WsPaths.ai('processes');
            const quests = WsPaths.ai('quests');
            if (!processes || !quests) { return undefined; }
            const def = new ProcessRepository(processes, quests).list().find((e) => e.id === process)?.definition;
            return def ? def.phases.map((p) => p.id) : undefined;
        },
        revisioningMode: (quest) => (require('../managers/extensionConfigStore') as typeof import('../managers/extensionConfigStore')).readQuestRevisioningMode(quest),
    };
}

/** The live ports: the todo manager writes, the user confirms in a modal dialog. */
export function liveReleaseTodoWriterPorts(): ReleaseTodoWriterPorts {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const todos = () => require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    const questsRoot = WsPaths.ai('quests') ?? '';
    const productsOf = (quest: string) => (require('../utils/questProducts') as typeof import('../utils/questProducts')).readQuestProducts(questsRoot, quest);
    const lookup = livePlanLookup();
    return {
        lookup,
        productQuest: (product) => lookup.quests().find((q) => productsOf(q).some((p) => p.id === product)),
        prmExists: (quest, product, version) => {
            const folder = productsOf(quest).find((p) => p.id === product)?.folder;
            const root = (require('../utils/workspaceLayout') as typeof import('../utils/workspaceLayout')).getLayout()?.root;
            if (!folder || !root) { return false; }
            const releaseFolder = path.join(root, folder, 'releases', version);
            const { releasePrmOf } = require('./spec-release-tools') as typeof import('./spec-release-tools');
            return fs.existsSync(releaseFolder) && !!releasePrmOf(releaseFolder, product);
        },
        dateCode: () => (require('../utils/idPrefix') as typeof import('../utils/idPrefix')).buildIdPrefix(new Date()),
        idRefusal: (id) => todos().todoIdRefusal(id),
        create: (quest, todo) => { todos().createTodoFromJson(quest, todo as TodoJson); },
        update: (quest, id, fields) => { todos().updateTodoFromJson(quest, id, fields); },
        confirm: async (question, detail) => {
            const vscode = require('vscode') as typeof import('vscode');
            const choice = await vscode.window.showWarningMessage(question, { modal: true, detail }, 'Change it');
            return choice === 'Change it';
        },
        now: () => new Date(),
        queueItems: (quest) => {
            void quest;
            try {
                const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
                return PromptQueueManager.instance.items.map((i) => ({ id: i.id, run: i.run ?? 'default', status: i.status }));
            } catch { return []; }
        },
    };
}

/** The caller: the window's quest and the lane the calling queue item runs in. */
function callerOf(): WriterCaller {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    let run: string | undefined;
    try { run = (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).currentQueueRole()?.run; } catch { /* outside the queue */ }
    // The user's own action (a page's edit, the RELEASE TODOS editor) changes a running release todo too.
    const byUser = (require('../services/tool-execution-context') as typeof import('../services/tool-execution-context')).isUserAction();
    return { quest: WsPaths.getWorkspaceQuestId() || 'default', ...(run ? { run } : {}), ...(byUser ? { byUser } : {}) };
}

export async function createReleaseTodoImpl(ports: ReleaseTodoWriterPorts, input: Partial<CreateReleaseTodoInput>, caller: WriterCaller): Promise<string> {
    return JSON.stringify(createReleaseTodo(ports, { ...input, release: input.release ?? '', title: input.title ?? '' }, caller));
}

export interface UpdateReleaseTodoToolInput {
    release?: string;
    changes?: ReleaseTodoChange[];
    reason?: string;
}

export async function updateReleaseTodoImpl(ports: ReleaseTodoWriterPorts, input: UpdateReleaseTodoToolInput, caller: WriterCaller): Promise<string> {
    return JSON.stringify(await updateReleaseTodo(ports, { release: input.release ?? '', changes: input.changes ?? [], ...(input.reason ? { reason: input.reason } : {}) }, caller));
}

/** tomAi_getReleaseState's arguments: `detail` `summary` / `full` (or false / true, as before). */
export type ReleaseStateToolInput = Omit<Partial<ReleaseStateInput>, 'detail'> & { detail?: boolean | 'summary' | 'full' };

/**
 * The release state: the release todo's part (services/releaseTodoWriter.ts) and, with `view`, the rest of
 * `buildReleaseView` for the release (10_rcy12) — in full, or as its summary (light, reasons, risk, marks, counts).
 * A release with no release todo yet answers the release view's part alone (`releaseTodo: null`).
 */
export async function getReleaseStateImpl(ports: ReleaseTodoWriterPorts, input: ReleaseStateToolInput, view?: (release: string) => ReleaseModel | undefined): Promise<string> {
    const full = !(input.detail === false || input.detail === 'summary');
    const release = input.release ?? '';
    const result = getReleaseState(ports, { ...input, release, detail: full });
    const model = view?.(release.trim());
    const part = model ? releasePart(model, full) : undefined;
    if (!result.ok) {
        return JSON.stringify(part && result.code === 'noReleaseTodo' ? { ok: true, releaseTodo: null, release: part } : result);
    }
    return JSON.stringify({ ...result, ...(part ? { release: part } : {}) });
}

/** The release view's part of the state: the model in full, or its summary. */
function releasePart(r: ReleaseModel, full: boolean): Record<string, unknown> {
    if (full) { return r as unknown as Record<string, unknown>; }
    const p = r.prm;
    return {
        ref: r.ref, quest: r.quest, status: r.status, ...(r.prmStatus ? { prmStatus: r.prmStatus } : {}), light: r.light, reasons: r.reasons,
        atRisk: r.atRisk, atRiskReasons: r.atRiskReasons, marks: r.marks,
        ...(p ? { kind: p.release.kind, line: p.release.line, base: p.release.base, counts: {
            changeItems: p.changeItems.length, dependencyChanges: p.dependencyChanges.length, syncPoints: p.syncPoints.length,
            owedReplays: p.owedReplays.length, defects: p.defects.length,
        } } : {}),
        results: r.results.map((x) => ({ check: x.check, at: x.at })),
    };
}

/** The release `ref`'s model from the live release view. */
function liveReleaseModel(ref: string): ReleaseModel | undefined {
    try {
        const { liveReleaseViewSources } = require('./releaseViewLive') as typeof import('./releaseViewLive');
        const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
        const sources = liveReleaseViewSources();
        if (!sources) { return undefined; }
        const answer = buildReleaseView(sources, { release: ref, releasedLimit: 'all' });
        return answer.products.flatMap((p) => [...p.inWork, ...p.planned, ...p.released]).find((r) => r.ref === ref);
    } catch { return undefined; }
}

export const CREATE_RELEASE_TODO_TOOL: SharedToolDefinition<Partial<CreateReleaseTodoInput>> = {
    name: 'tomAi_createReleaseTodo',
    displayName: 'Create Release Todo',
    description:
        'Create **the** release todo of a release (`release`: `<product>@<major>.<minor>.<patch>`) in the quest that holds the product (its '
        + '`quest.yaml`), one checked write: `group_kind: release`, `release`, `product`, `title`, and optionally `work_type`, `review`, '
        + '`revisioning_mode`, `guidelines` and `correlationId` (an issue\'s change item). It has no release phase todos yet (tomAi_updateReleaseTodo '
        + 'adds them); the caller starts the release\'s process on it. Refused: `invalidRelease`, `unknownProduct`, `notOwner` (called from another '
        + 'quest), `prmMissing` (the release folder\'s PRM must exist), `releaseTwice` (a release has exactly one), `idRefused`, `planRefused`.',
    tags: ['release', 'todos', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release', 'title'],
        properties: {
            release: { type: 'string', description: 'The release, `<product>@<major>.<minor>.<patch>`.' },
            title: { type: 'string' },
            work_type: { type: 'string', description: 'The process (or `none`) its release phase todos run by, unless one sets its own.' },
            review: { type: 'string', enum: ['review', 'no_review', 'default'] },
            revisioning_mode: { type: 'string', enum: ['main', 'releasebranch-strict', 'releasebranch-free'] },
            guidelines: { type: 'object', description: 'Aspect choices for the release level.' },
            correlationId: { type: 'string', description: 'The correlation id of an issue\'s change item.' },
        },
    },
    execute: async (input) => createReleaseTodoImpl(liveReleaseTodoWriterPorts(), input ?? {}, callerOf()),
};

export const UPDATE_RELEASE_TODO_TOOL: SharedToolDefinition<UpdateReleaseTodoToolInput> = {
    name: 'tomAi_updateReleaseTodo',
    displayName: 'Update Release Todo',
    description:
        'Re-plan a release\'s release todo (`release`) with `changes`, checked together and written all or nothing: `addPhaseTodo {releasePhase, '
        + 'title?}` (a phase of the release\'s process that has none yet), `removePhaseTodo {phaseTodo}`, `addMember {phaseTodo, member, phase?}` (a '
        + 'group or todo of the owning quest, a `<quest>/<id>` group of another quest, a partner member), `removeMember`, `reorder {phaseTodo, '
        + 'phase, members}`, `moveMember {member, to, phase?}`, `repeatTodo {todo}`; `reason?` goes into the release todo\'s notes with every '
        + 'change. Rights: only the owning quest; a group in another quest only that quest (`foreignGroup`: ask through the release\'s PRM and '
        + 'the dependency update); once the release todo\'s process runs, only the release\'s lane `rel-<product>-<x>_<y>_<z>` and you '
        + '(`releaseRunning`). Large changes (removing a release phase todo, moving started work between phases) are confirmed by you, no deputy '
        + '(`declined`). Also refused: `noReleaseTodo`, `notOwner`, `planRefused` (with the findings), `unknownChange` and the per-change codes.',
    tags: ['release', 'todos', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['release', 'changes'],
        properties: {
            release: { type: 'string', description: 'The release, `<product>@<major>.<minor>.<patch>`.' },
            changes: { type: 'array', items: { type: 'object' }, description: 'The changes, each `{op, ...}` (see the description).' },
            reason: { type: 'string', description: 'Why, for the notes.' },
        },
    },
    execute: async (input) => {
        const ports = liveReleaseTodoWriterPorts();
        const text = await updateReleaseTodoImpl(ports, input ?? {}, callerOf());
        return withManualLanesRebuilt(ports, input?.release, text);
    },
};

/** After a re-plan: the release's manual lanes rebuilt from their current phase on (08_cex11), named in the answer. */
async function withManualLanesRebuilt(ports: ReleaseTodoWriterPorts, release: string | undefined, text: string): Promise<string> {
    let answer: Record<string, unknown>;
    try { answer = JSON.parse(text) as Record<string, unknown>; } catch { return text; }
    if (answer.ok !== true || !release) { return text; }
    const { findReleaseTodo } = require('../services/releaseTodoWriter') as typeof import('../services/releaseTodoWriter');
    const rel = findReleaseTodo(ports.lookup, release);
    if (!rel) { return text; }
    try {
        const { rebuildManualLanesLive } = require('./release-todo-queue-tools') as typeof import('./release-todo-queue-tools');
        const rebuilt = await rebuildManualLanesLive(rel.quest, rel.id);
        return rebuilt.length ? JSON.stringify({ ...answer, manualLanesRebuilt: rebuilt }) : text;
    } catch (e) {
        return JSON.stringify({ ...answer, manualLanesRebuildError: (e as Error).message });
    }
}

export const GET_RELEASE_STATE_TOOL: SharedToolDefinition<ReleaseStateToolInput> = {
    name: 'tomAi_getReleaseState',
    displayName: 'Get Release State',
    description:
        'The state of a release (`release`): its release todo with its release phase todos — each with its members, their states and quests, '
        + 'the way it runs and its run, the process item, the phase hold, hand changes — failures, overdue members, reviews, the release todo\'s '
        + 'own process position and the plan\'s findings — and `release`, the rest of the RELEASE EXPLORER\'s content (`buildReleaseView`: light, reasons, '
        + 'risk, marks, the PRM\'s parts, the checks\' last results); a release without a release todo yet answers `release` alone (`releaseTodo: null`). '
        + '`quest` narrows it to one quest\'s members; `detail: summary` gives member counts and the release\'s summary (`full`, the default, everything); '
        + '`since` (a date or date-time) adds `nothingNew`. Read-only.',
    tags: ['release', 'todos', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            release: { type: 'string', description: 'The release, `<product>@<major>.<minor>.<patch>`.' },
            quest: { type: 'string' },
            detail: { type: 'string', enum: ['summary', 'full'], description: 'Default `full`.' },
            since: { type: 'string', description: 'A date (YYYY-MM-DD) or date-time.' },
        },
    },
    execute: async (input) => getReleaseStateImpl(liveReleaseTodoWriterPorts(), input ?? {}, liveReleaseModel),
};

export const RELEASE_TODO_TOOLS_LIST = [CREATE_RELEASE_TODO_TOOL, UPDATE_RELEASE_TODO_TOOL, GET_RELEASE_STATE_TOOL];
