/**
 * What the TomSpecs (SOM) tool modules share: the dependency set, input path
 * resolution inside the workspace, the document header every document answer
 * carries, failure answers, and the live dependencies for the extension.
 */

import { getLayout, layoutWorkspaceFolder } from '../utils/workspaceLayout';
import * as path from 'path';
import * as vscode from 'vscode';

import { isInsideWorkspace, resolveAgainstWsRoot } from './file-primitives';
import { SomDocumentError, SomDocumentStore } from '../services/som-document-store';
import type { LoadedSomDocument } from '../services/som-document-store';
import { SomModelService } from '../services/som-model-service';
import { SpecPathError } from '../services/som-spec-inspector';
import { SomSearchCursors } from '../services/som-search-cursors';
import { somDocumentStore } from '../services/som-document-io-vscode';
import { agentAuthorId, reviewMemberId } from '../utils/reviewAuthors';

export interface SpecToolDeps {
    /** Workspace root; relative `file` / `dir` inputs resolve against it, and nothing outside it is read. */
    wsRoot: string;
    /**
     * The `.tom` configuration layers, root first (utils/workspaceLayout.ts), where DocSpecs schemas are looked
     * up after the walk inside the workspace folder (02_wslayout-7). Unset: only the walk up to `wsRoot`.
     */
    configLayers?: readonly string[];
    store: SomDocumentStore;
    service: SomModelService;
    /** specListDocuments' time budget when the input gives none; default SPEC_LIST_TIME_BUDGET_MS (spec-tools.ts). */
    listTimeBudgetMs?: number;
    /**
     * Finds specListDocuments' candidate files under a folder (absolute paths,
     * any order). The live deps use vscode.workspace.findFiles
     * ({@link vscodeSpecCandidates}); without it, or when it fails, the tool
     * walks the folders itself.
     */
    findCandidates?: (startAbs: string, opts: { deadline: number; cap: number }) => Promise<SpecCandidateSearch>;
    /** Open search cursors; default the extension-wide set. */
    cursors?: SomSearchCursors;
    /**
     * The author an agent's annotation is signed with when the call names none
     * (`agent_<role>`, src/utils/reviewAuthors.ts). Unset: unsigned.
     */
    agentAuthor?: () => string;
    /**
     * The current user's review member id (`review.memberId`, Status Page:
     * Team review): the default author of an answer or a marked change. ''
     * when unset.
     */
    memberAuthor?: () => string;
    /**
     * The run's chat variable `active-change-items` (a comma-separated list the release run's steps set): the change
     * items a write in a release in work serves when the call names none (spec-release-marks.ts). Unset: none.
     */
    activeChangeItems?: () => string | undefined;
}

/**
 * The author of an answer: the call's `author` (`''` writes none — a team
 * answer), else the user's review member id when set, else none.
 */
export function memberAuthorFor(deps: Pick<SpecToolDeps, 'memberAuthor'>, author: string | null | undefined): string | null {
    if (typeof author === 'string') { return author.trim() || null; }
    return deps.memberAuthor?.() || null;
}

/**
 * The author of a marked change an agent writes: the call's `author` (`''`
 * writes none — an unattributed mark; the user's member id when the agent
 * writes down what the user said), else `agent_<role>` — an agent's proposal
 * is signed as the agent's, as its comments are.
 */
export function agentAuthorFor(deps: Pick<SpecToolDeps, 'agentAuthor'>, author: string | null | undefined): string | null {
    if (typeof author === 'string') { return author.trim() || null; }
    return deps.agentAuthor?.() || null;
}

export const json = (value: unknown): string => JSON.stringify(value);

/** What a candidate finder found, and why it stopped early when it did. */
export interface SpecCandidateSearch {
    files: string[];
    stoppedBy?: 'time' | 'candidates';
}

/** The files specListDocuments looks at: `*.tomspecs.yaml`, `*.tomspecs.md` and the readable renditions `*.readable.md` (the peek decides). */
export const SPEC_CANDIDATE_GLOB = '**/*.{tomspecs.yaml,tomspecs.md,readable.md}';
/** Never searched: dependencies, build output, scratch space and dot folders (VCS and tool state). */
export const SPEC_CANDIDATE_EXCLUDE = '{**/node_modules/**,**/out/**,**/dist/**,**/build/**,**/ztmp/**,**/.*/**}';

/**
 * The candidate files under `startAbs` through vscode.workspace.findFiles
 * (ripgrep, symlinked folders followed as VS Code's search does), cancelled at
 * `deadline`. At most `cap`; reaching it is `stoppedBy: 'candidates'`, the
 * deadline `stoppedBy: 'time'` (nothing found then is reported, as findFiles
 * gives no partial answer).
 */
export async function vscodeSpecCandidates(startAbs: string, opts: { deadline: number; cap: number }): Promise<SpecCandidateSearch> {
    const cts = new vscode.CancellationTokenSource();
    const timer = setTimeout(() => cts.cancel(), Math.max(0, opts.deadline - Date.now()));
    try {
        const uris = await vscode.workspace.findFiles(
            new vscode.RelativePattern(vscode.Uri.file(startAbs), SPEC_CANDIDATE_GLOB), SPEC_CANDIDATE_EXCLUDE, opts.cap, cts.token);
        if (cts.token.isCancellationRequested) { return { files: [], stoppedBy: 'time' }; }
        return { files: uris.map((u) => u.fsPath), ...(uris.length >= opts.cap ? { stoppedBy: 'candidates' as const } : {}) };
    } catch (e) {
        if (cts.token.isCancellationRequested) { return { files: [], stoppedBy: 'time' }; }
        throw e;
    } finally {
        clearTimeout(timer);
        cts.dispose();
    }
}

/** A failure answer: the message, plus the error code and recovery hint when there is one. */
export function failure(e: unknown): string {
    if (e instanceof SomDocumentError) {
        return json({ ok: false, code: e.code, error: e.message });
    }
    if (e instanceof SpecPathError) {
        return json({ ok: false, code: 'unresolvedPath', error: e.message, ...(e.nearest ? { nearest: e.nearest } : {}) });
    }
    return json({ ok: false, error: (e as Error).message });
}

export function toWorkspacePath(deps: SpecToolDeps, absolute: string): string {
    return path.relative(deps.wsRoot, absolute).split(path.sep).join('/');
}

export function resolveInput(deps: SpecToolDeps, file: string): string {
    const resolved = resolveAgainstWsRoot(file, deps.wsRoot);
    if (!isInsideWorkspace(resolved, deps.wsRoot)) {
        throw new Error(`Path is outside the workspace: ${file}`);
    }
    return resolved;
}

export function loadDocument(deps: SpecToolDeps, file: string): LoadedSomDocument {
    return deps.store.load(resolveInput(deps, file));
}

/** The document-level facts every document answer carries. */
export function documentHeader(deps: SpecToolDeps, loaded: LoadedSomDocument): Record<string, unknown> {
    return {
        file: toWorkspacePath(deps, loaded.filePath),
        format: loaded.format,
        root: loaded.root.sectionId ?? loaded.root.type,
        stamp: loaded.stamp,
        editability: loaded.editability,
        readOnlyReason: loaded.readOnlyReason,
        revision: loaded.revision,
    };
}

// ---------------------------------------------------------------------------
// Live dependencies and shared parameter text
// ---------------------------------------------------------------------------

/** The extension's open search cursors (tomAi_specSearch / tomAi_specSearchIterate). */
export const sharedCursors = new SomSearchCursors();

export function liveDeps(): SpecToolDeps {
    return {
        wsRoot: layoutWorkspaceFolder() ?? '',
        configLayers: getLayout()?.configLayers ?? [],
        store: somDocumentStore(),
        service: SomModelService.instance,
        cursors: sharedCursors,
        findCandidates: vscodeSpecCandidates,
        agentAuthor: liveAgentAuthor,
        memberAuthor: () => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { loadSendToChatConfig } = require('../utils/sendToChatConfig') as typeof import('../utils/sendToChatConfig');
                return reviewMemberId(loadSendToChatConfig());
            } catch { return ''; }
        },
        activeChangeItems: () => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const store = (require('../managers/chatVariablesStore') as typeof import('../managers/chatVariablesStore')).ChatVariablesStore.instance;
                return store.custom['active-change-items'];
            } catch { return undefined; }
        },
    };
}

/**
 * `agent_<role>`: the role the prompt runs as (services/queueRoleContext.ts:
 * the queue stage's todo or item role, the process position's, the run's
 * default, else the window's `role` chat variable). Loaded on first use (the
 * stores import vscode and the whole manager layer).
 */
function liveAgentAuthor(): string {
    let role = '';
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        role = (require('../services/queueRoleContext') as typeof import('../services/queueRoleContext')).livePromptRole().role;
    } catch { /* no stores yet: unsigned role */ }
    return agentAuthorId(role);
}

export const FILE_PARAM = {
    type: 'string',
    description: 'A TomSpecs document: `*.tomspecs.yaml` or a SOM-rendered `*.tomspecs.md`. Workspace-relative or absolute (inside the workspace).',
};
export const PATH_PARAM_HINT =
    'A document path: the root section id, field segments and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`; take it from tomAi_specOutline.';
/** Where an agent should look before reading or writing a document. */
export const FIRST_LOOK =
    ' Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path).';
/** Every single-edit tool points to the batch. */
export const BATCH_HINT =
    ' For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.';
export const UNRESOLVED_NOTE =
    'A path that does not resolve answers `code:"unresolvedPath"` with the nearest node that does.';

