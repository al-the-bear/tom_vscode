/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The review tools (collab_execution 07_cex10; the logic: services/reviewTools.ts, the records: utils/reviewRecords.ts):
 * `tomAi_getReviewContext`, `tomAi_recordReview` and `tomAi_resolveReviewLimit`, with their live ports — the todo store,
 * the review folder `_ai/quests/<quest>/reviews/<unit>/`, git, the branch registry, the queue — and the merge's review
 * check (services/branches.ts `setMergeReviewCheck`), installed at activation.
 */

import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';

import type { SharedToolDefinition } from './shared-tool-registry';
import {
    getReviewContext, mergeReviewCheck, recordReview, recordReviewStart, resolveReviewLimit,
    type RangeCommit, type ReviewToolPorts,
} from '../services/reviewTools';
import { liveReviewPorts } from '../services/reviewTodos';
import { parseReviewState, reviewStateText, type ReviewCheckResult, type ReviewFinding } from '../utils/reviewRecords';

export interface ReviewUnitInput { groupId?: string; todoId?: string; questId?: string }

const unitRef = (input: ReviewUnitInput): string | undefined => input.groupId?.trim() || input.todoId?.trim() || undefined;

/* eslint-disable @typescript-eslint/no-require-imports -- the live parts load the queue, the store and git only when called */
function git(cwd: string, args: string[]): Promise<string | undefined> {
    return new Promise((resolve) => {
        execFile('git', ['-C', cwd, ...args], { maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err ? undefined : String(stdout).trim()));
    });
}

/** The live ports of the review tools. */
export function liveReviewToolPorts(): ReviewToolPorts {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const todos = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    const base = liveReviewPorts();
    const root = (): string => WsPaths.wsRoot ?? process.cwd();
    const abs = (repository: string): string => (path.isAbsolute(repository) ? repository : path.join(tomRoot(), ...repository.split('/')));
    const tomRoot = (): string => {
        try {
            const repo = require('./repository-tools.js') as typeof import('./repository-tools');
            const read = repo.readReposFile(repo.liveRepositorySource);
            return read.ok ? read.root : root();
        } catch { return root(); }
    };
    const reviewDir = (quest: string, unit: string): string => WsPaths.ai('quests', quest, 'reviews', unit) ?? path.join(root(), '_ai', 'quests', quest, 'reviews', unit);
    const resourcesOf = async (quest: string, id: string): Promise<string[]> => {
        try { return (await (require('./leasesLive') as typeof import('./leasesLive')).liveTodoLeaseNeeds(quest, id)).resources; } catch { return []; }
    };
    const resourceRepositories = (): Array<{ absolutePath: string; url: string }> => {
        try {
            const repo = require('./repository-tools.js') as typeof import('./repository-tools');
            const read = repo.readReposFile(repo.liveRepositorySource);
            if (!read.ok) { return []; }
            const repos = read.entries.filter((e) => e.cloned && e.url).map((e) => ({ absolutePath: path.join(read.root, ...e.path.split('/')), url: e.url! }));
            return read.rootRepository.url ? [...repos, { absolutePath: read.root, url: read.rootRepository.url }] : repos;
        } catch { return []; }
    };
    const { localFolderOfResource } = require('../utils/defaultResources') as typeof import('../utils/defaultResources');
    const repositoryOfFolder = async (folder: string): Promise<{ repository: string; path: string } | undefined> => {
        const top = await git(folder, ['rev-parse', '--show-toplevel']);
        if (!top) { return undefined; }
        const rel = path.relative(tomRoot(), top).split(path.sep).join('/') || '.';
        const inner = path.relative(top, folder).split(path.sep).join('/');
        return { repository: rel, path: inner };
    };
    return {
        ...base,
        update: (quest, id, fields) => { todos.updateTodo(quest, id, fields as never); },
        readState: (quest, unit) => {
            try { return parseReviewState(fs.readFileSync(path.join(reviewDir(quest, unit), 'state.yaml'), 'utf8')); } catch { return { rounds: [] }; }
        },
        writeState: (quest, unit, state) => {
            const dir = reviewDir(quest, unit);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'state.yaml'), reviewStateText(state));
        },
        writeFile: (quest, unit, name, text) => {
            const dir = reviewDir(quest, unit);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, name), text);
            return path.relative(root(), path.join(dir, name)).split(path.sep).join('/');
        },
        repositories: async (quest, id) => {
            const out = new Map<string, Set<string>>();
            for (const resource of await resourcesOf(quest, id)) {
                const folder = localFolderOfResource(resource, resourceRepositories());
                if (!folder || !fs.existsSync(folder)) { continue; }
                const r = await repositoryOfFolder(folder);
                if (!r) { continue; }
                const set = out.get(r.repository) ?? new Set<string>();
                if (r.path) { set.add(r.path); }
                out.set(r.repository, set);
            }
            return [...out].map(([repository, paths]) => ({ repository, paths: [...paths] }));
        },
        head: (repository) => git(abs(repository), ['rev-parse', 'HEAD']),
        commits: async (repository, from, to, paths) => {
            const outText = await git(abs(repository), ['log', '--format=%H%x09%an%x09%s', `${from}..${to}`, ...(paths?.length ? ['--', ...paths] : [])]);
            return (outText ?? '').split('\n').filter(Boolean).map((l): RangeCommit => { const [sha, author, ...subject] = l.split('\t'); return { sha, author, subject: subject.join('\t') }; });
        },
        branches: (quest, id) => {
            const { machineBranchStore } = require('../services/branchStore') as typeof import('../services/branchStore');
            const records = machineBranchStore()?.records() ?? [];
            const release = base.releaseOf(quest, id)?.record as { release?: unknown } | undefined;
            const key = typeof release?.release === 'string' ? release.release : undefined;
            return records
                .filter((r) => r.state === 'active' && ((key && r.release === key) || r.branch.endsWith(`/${id}`)))
                .map((r) => ({ repository: r.repository, branch: r.branch, worktree: r.worktree, baseSha: r.baseSha }));
        },
        branchLog: (quest, id, run, detail) => {
            const { machineBranchStore } = require('../services/branchStore') as typeof import('../services/branchStore');
            const store = machineBranchStore();
            if (!store) { return; }
            const release = base.releaseOf(quest, id)?.record as { release?: unknown } | undefined;
            const key = typeof release?.release === 'string' ? release.release : undefined;
            for (const r of store.records().filter((b) => b.state === 'active' && ((key && b.release === key) || b.branch.endsWith(`/${id}`)))) {
                store.log({ at: new Date().toISOString(), action: 'review', repository: r.repository, branch: r.branch, ...(r.release ? { release: r.release } : {}), run, who: 'tomAi_recordReview', detail: `${id}: ${detail}` });
            }
        },
        howRan: (run) => {
            const { processSettingsRuntime } = require('../services/processSettingsRuntime') as typeof import('../services/processSettingsRuntime');
            const process = processSettingsRuntime.active(run)[0]?.process;
            return process ? { process } : {};
        },
        sendEvent: (quest, run, role, text) => {
            const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
            const own = WsPaths.getWorkspaceQuestId();
            if (quest === own) {
                void PromptQueueManager.instance.enqueue({ originalText: text, run, runIsExplicit: true, role, initialStatus: 'pending', automatic: true } as never);
            } else {
                const { postInboxItem } = require('./send-to-quest-tools') as typeof import('./send-to-quest-tools');
                void Promise.resolve((postInboxItem as unknown as (q: string, item: Record<string, unknown>) => unknown)(quest, { text, run, role }));
            }
        },
        notify: (text) => {
            try { void (require('./chat-enhancement-tools') as typeof import('./chat-enhancement-tools')).notifyUserLive({ message: text, channel: 'vscode' } as never); } catch { /* no window */ }
        },
        log: (line) => {
            try { (require('../services/branchStore') as typeof import('../services/branchStore')).machineBranchStore(); } catch { /* none */ }
            console.log(`[review] ${line}`);
        },
        now: () => new Date(),
        deputyDelayMinutes: (quest, run) => {
            try {
                const { resolveDeputySetting } = require('../utils/deputySetting') as typeof import('../utils/deputySetting');
                const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
                const { readQuestDeputy } = require('../managers/extensionConfigStore') as typeof import('../managers/extensionConfigStore');
                const { loadSendToChatConfig } = require('../utils/sendToChatConfig') as typeof import('../utils/sendToChatConfig');
                const q = PromptQueueManager.instance;
                const d = resolveDeputySetting({ run: q.hasOwnRunSettings(run) ? q.runQueueSettings(run).deputy : undefined, quest: readQuestDeputy(quest), workspace: loadSendToChatConfig()?.deputy });
                return d.who === 'user' ? Number.POSITIVE_INFINITY : d.afterMinutes;
            } catch { return Number.POSITIVE_INFINITY; }
        },
        queueAfter: (quest, run, items) => {
            const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
            const { REVIEWER_ROLE, REVIEWER_SESSION, reviewerSessionName } = require('../utils/reviewSetting') as typeof import('../utils/reviewSetting');
            for (const it of items) {
                void PromptQueueManager.instance.enqueue({
                    originalText: it.text, run, runIsExplicit: true, initialStatus: 'pending',
                    ...(it.review ? { role: REVIEWER_ROLE, session: { name: reviewerSessionName(run), basedOn: REVIEWER_SESSION.basedOn, mode: REVIEWER_SESSION.mode } } : {}),
                } as never);
            }
        },
        releaseKeyOf: (quest, id) => {
            const rel = base.releaseOf(quest, id)?.record as { release?: unknown } | undefined;
            const m = typeof rel?.release === 'string' ? /^(.+)@(\d+\.\d+\.\d+.*)$/.exec(rel.release) : null;
            return m ? { product: m[1], version: m[2] } : undefined;
        },
        releaseRun: (product, version) => (require('../utils/processRuns') as typeof import('../utils/processRuns')).releaseRunName(product, version),
        resourcesByRepository: async (quest, id) => {
            const out: Record<string, string[]> = {};
            for (const resource of await resourcesOf(quest, id)) {
                const folder = localFolderOfResource(resource, resourceRepositories());
                const r = folder && fs.existsSync(folder) ? await repositoryOfFolder(folder) : undefined;
                if (r) { out[r.repository] = [...(out[r.repository] ?? []), resource]; }
            }
            return out;
        },
    };
}

/** The window's quest and the run of the calling item (else the window's run). */
function callerContext(input: ReviewUnitInput): { quest: string; run: string } {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    let run = 'default';
    try {
        const { currentQueueRole } = require('../services/queueRoleContext') as typeof import('../services/queueRoleContext');
        run = currentQueueRole()?.run ?? run;
    } catch { /* outside the queue */ }
    return { quest: input.questId?.trim() || WsPaths.getWorkspaceQuestId() || 'default', run };
}

/** Record a unit's start for its review ranges (the GROUP walk, the loop, a single todo's item); never fatal. */
export function liveRecordReviewStart(quest: string, ref: string, run: string): void {
    void recordReviewStart(liveReviewToolPorts(), quest, ref, run).catch(() => undefined);
}

/** Install the merge's review check (services/branches.ts) and the start recorder (services/reviewTools.ts). */
export function installReviewMergeCheck(): () => void {
    const branches = require('../services/branches') as typeof import('../services/branches');
    const reviewTools = require('../services/reviewTools') as typeof import('../services/reviewTools');
    reviewTools.setReviewStartRecorder(liveRecordReviewStart);
    branches.setMergeReviewCheck((record) => {
        const ports = liveReviewToolPorts();
        const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
        const quest = WsPaths.getWorkspaceQuestId() || 'default';
        const units = reviewUnitsOfBranch({
            find: ports.find,
            releaseTodos: (q, key) => {
                const { liveTodoSource } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
                const resolverModule = require('../utils/todoResolver') as typeof import('../utils/todoResolver');
                return new resolverModule.TodoResolver(liveTodoSource()).liveEntries(q).filter((t) => t.entry.group_kind === 'release' && t.entry.release === key).map((t) => String(t.entry.id));
            },
        }, quest, record);
        const verdict = mergeReviewCheck(ports, units, record.run);
        if (verdict.reason) { ports.log(`merge of ${record.branch}: ${verdict.reason}`); }
        return verdict;
    });
    return () => { branches.setMergeReviewCheck(undefined); reviewTools.setReviewStartRecorder(undefined); };
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** The units a branch carries: a release branch its release todo's groups, a unit branch (`<kind>/<id>`) that unit. */
export function reviewUnitsOfBranch(ports: Pick<ReviewToolPorts, 'find'> & { releaseTodos?(quest: string, key: string): string[] }, quest: string, record: { kind: string; branch: string; release?: string }): Array<{ quest: string; id: string }> {
    if (record.kind === 'release' && record.release) {
        const ids = ports.releaseTodos?.(quest, record.release) ?? [];
        const groups: Array<{ quest: string; id: string }> = [];
        for (const id of ids) {
            const rel = ports.find(quest, id);
            for (const m of rel?.record.comprised_of ?? []) {
                const g = ports.find(rel!.quest, m);
                if (g && (g.record.status === 'group' || (g.record.comprised_of?.length ?? 0) > 0) && g.record.group_kind !== 'release_phase') { groups.push({ quest: g.quest, id: g.record.id }); }
            }
        }
        return groups;
    }
    const id = record.branch.slice(record.branch.indexOf('/') + 1);
    const found = ports.find(quest, id);
    return found ? [{ quest: found.quest, id: found.record.id }] : [];
}

// ---------------------------------------------------------------- the tools

export interface GetReviewContextInput extends ReviewUnitInput { run?: string }

export async function getReviewContextImpl(ports: ReviewToolPorts, input: GetReviewContextInput, ctx: { quest: string; run: string }): Promise<string> {
    const ref = unitRef(input);
    if (!ref) { return JSON.stringify({ ok: false, code: 'noUnit', error: 'Give `groupId` or `todoId`.' }); }
    const answer = await getReviewContext(ports, { quest: ctx.quest, ref, run: input.run ?? ctx.run });
    return JSON.stringify('error' in answer ? { ok: false, code: 'unknownUnit', error: answer.error } : { ok: true, ...answer });
}

export interface RecordReviewToolInput extends ReviewUnitInput {
    round: number;
    verdict: string;
    checks?: ReviewCheckResult[];
    findings?: ReviewFinding[];
}

export async function recordReviewImpl(ports: ReviewToolPorts, input: RecordReviewToolInput, ctx: { quest: string; run: string; by?: string }): Promise<string> {
    const ref = unitRef(input);
    if (!ref) { return JSON.stringify({ ok: false, code: 'noUnit', error: 'Give `groupId` or `todoId`.' }); }
    return JSON.stringify(await recordReview(ports, {
        quest: ctx.quest, ref, run: ctx.run, round: Number(input.round), verdict: String(input.verdict),
        ...(input.checks ? { checks: input.checks } : {}), ...(input.findings ? { findings: input.findings } : {}), ...(ctx.by ? { by: ctx.by } : {}),
    }));
}

export interface ResolveReviewLimitInput extends ReviewUnitInput { choice?: string; reason?: string }

export function resolveReviewLimitImpl(ports: ReviewToolPorts, input: ResolveReviewLimitInput, ctx: { quest: string; run: string }): string {
    const ref = unitRef(input);
    if (!ref) { return JSON.stringify({ ok: false, code: 'noUnit', error: 'Give `groupId`.' }); }
    return JSON.stringify(resolveReviewLimit(ports, { quest: ctx.quest, ref, run: ctx.run, ...(input.choice ? { choice: input.choice } : {}), ...(input.reason ? { reason: input.reason } : {}) }));
}

const UNIT_PROPS = {
    groupId: { type: 'string', description: 'The group reviewed (an id of the window\'s quest, or `<quest>/<id>`).' },
    todoId: { type: 'string', description: 'Instead: the single todo reviewed.' },
    questId: { type: 'string', description: 'The quest. Default: the window\'s.' },
} as const;

export const GET_REVIEW_CONTEXT_TOOL: SharedToolDefinition<GetReviewContextInput> = {
    name: 'tomAi_getReviewContext',
    displayName: 'Get Review Context',
    description:
        'What a reviewer reads, in one call, for a group (`groupId`) or a single todo (`todoId`): its members (title, description with ' +
        'DONE WHEN, status, completion), the change per repository — on a branch from its base commit to its head, on main from the ' +
        'commit recorded when the work started to the head, limited to the unit\'s paths — with commits by others marked `other`, the ' +
        'earlier rounds with their findings and review files, how it ran (run, process), the resolved review setting with its level, ' +
        'the open review todo and `reviewedBy` (`review-todo`: the built-in review todo covers the group; `process-step`: a process step ' +
        'stands in), and `nextRound`. Read-only.',
    tags: ['review', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: { type: 'object', properties: { ...UNIT_PROPS, run: { type: 'string', description: 'The run whose settings resolve the review setting. Default: the calling item\'s.' } } },
    execute: async (input) => getReviewContextImpl(liveReviewToolPorts(), input ?? {}, callerContext(input ?? {})),
};

export const RECORD_REVIEW_TOOL: SharedToolDefinition<RecordReviewToolInput> = {
    name: 'tomAi_recordReview',
    displayName: 'Record Review',
    description:
        'Record a review round\'s verdict for a group (`groupId`) or a single todo (`todoId`): `round`, `verdict` (passed, failed, ' +
        'inconclusive), `checks` ([{check, result: passed|failed|n/a, note}] for completeness, correctness, analysis, tests, documentation, ' +
        'scope, commits) and `findings` ([{severity: blocking|advisory, repository, check, text, change}]). Round 1 fails on any finding, later ' +
        'rounds only on a blocking one. It writes `_ai/quests/<quest>/reviews/<unit>/review-<round>.md`, completes the round\'s review todo, and ' +
        'on failed files one rework todo per repository ahead of the next review todo (a process step standing in, without a review todo, ' +
        'gets the rework only); after three failed rounds, or an inconclusive one, the group waits for the decision (tomAi_resolveReviewLimit) ' +
        'and its release master (else the quest master) is told. A second verdict for a round is refused (`roundRecorded`).',
    tags: ['review', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        required: ['round', 'verdict'],
        properties: {
            ...UNIT_PROPS,
            round: { type: 'number', description: 'The round, from 1 (tomAi_getReviewContext `nextRound`).' },
            verdict: { type: 'string', enum: ['passed', 'failed', 'inconclusive'] },
            checks: { type: 'array', items: { type: 'object' }, description: 'The checklist: [{check, result, note}].' },
            findings: { type: 'array', items: { type: 'object' }, description: 'The findings: [{severity, repository, check, text, change}].' },
        },
    },
    execute: async (input) => recordReviewImpl(liveReviewToolPorts(), input ?? ({} as RecordReviewToolInput), { ...callerContext(input ?? {}), by: 'agent' }),
};

export const RESOLVE_REVIEW_LIMIT_TOOL: SharedToolDefinition<ResolveReviewLimitInput> = {
    name: 'tomAi_resolveReviewLimit',
    displayName: 'Resolve Review Limit',
    description:
        'Apply the decision a group waits for after three failed review rounds (or an inconclusive one): the user\'s answer written on the ' +
        'group\'s decision (Another round, Stop the group, Accept as it is), else a deputy\'s `choice` with its `reason` — after the deputy ' +
        'delay, Another round (once) or Stop the group, never Accept as it is. Another round files the rework of the open findings and a ' +
        'review todo; Stop the group sets the group failed; Accept as it is files the open findings as a follow-up todo outside the group. ' +
        'Refused: `noChoice`, `noReason`, `refused` (the rule it breaks).',
    tags: ['review', 'quest', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: false,
    inputSchema: {
        type: 'object',
        properties: {
            groupId: UNIT_PROPS.groupId, questId: UNIT_PROPS.questId,
            choice: { type: 'string', enum: ['Another round', 'Stop the group', 'Accept as it is'], description: 'A deputy\'s choice; the user\'s answer on the group wins.' },
            reason: { type: 'string', description: 'A deputy\'s reason.' },
        },
    },
    execute: async (input) => resolveReviewLimitImpl(liveReviewToolPorts(), input ?? {}, callerContext(input ?? {})),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const REVIEW_TOOLS: SharedToolDefinition<any>[] = [GET_REVIEW_CONTEXT_TOOL, RECORD_REVIEW_TOOL, RESOLVE_REVIEW_LIMIT_TOOL];
