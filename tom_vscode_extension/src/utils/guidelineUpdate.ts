/**
 * Updating a workspace's guidelines from the workspace template the extension carries (vscimpb204, "@T: Update
 * Workspace Guidelines", handlers/updateWorkspaceGuidelines-handler.ts). Pure: the plan per file, the report, the
 * record of what the template wrote.
 *
 * Each level is updated from its part of the template — the root from `root/`, a workspace folder from `workspace/`,
 * a standalone folder from both together — and only its guidelines folders (`_agent_guidelines/`,
 * `_copilot_guidelines/`) and, at the root (or a standalone folder), the root's skills `.claude/skills/` (vscimpb212). To tell a file the user changed from one the template wrote, Setup and every update
 * record the template's content of each guideline they write (its SHA-256) in the level's
 * `.tom/workspace_template_files.json`:
 *
 * - **new** — the template has it, the folder does not: written;
 * - **same** — the folder's file is the template's: nothing to do;
 * - **update** — the folder's file is what the template wrote last (the record says so), the template's is newer:
 *   written;
 * - **changedLocally** — the folder's file differs from both (the user changed it, or there is no record of what
 *   the template wrote): kept, unless the user overwrites all;
 * - **unknown** — the folder has it, the template does not (the user's own, or one the template no longer carries):
 *   kept, unless the user overwrites all and deletes unknown guidelines.
 *
 * The modes: `keepMine` (the default: new and update written, the user's changes and unknown files kept),
 * `overwriteAll` (every file the template has written as the template has it), `overwriteAllDeleteUnknown` (and
 * every unknown guideline deleted: the folder becomes the template's).
 */

import { createHash } from 'crypto';
import * as path from 'path';

/** The record of what the template wrote, in a level's folder. */
export const TEMPLATE_FILES_MANIFEST = path.join('.tom', 'workspace_template_files.json');

/** The guidelines folders a level's update covers. */
export const GUIDELINE_FOLDERS = ['_agent_guidelines', '_copilot_guidelines'] as const;

/** The root's skills (vscimpb212): updated at the root level (and a standalone folder's) beside its guidelines. */
export const SKILL_FOLDERS = ['.claude/skills'] as const;

/** Everything the template writes and the record keeps: the guidelines and the root's skills. */
export const TEMPLATE_TRACKED_FOLDERS: readonly string[] = [...GUIDELINE_FOLDERS, ...SKILL_FOLDERS];

/** The folders a level's update covers: the root (or a standalone folder) its guidelines and skills, a workspace folder its guidelines. */
export function levelFolders(kind: 'root' | 'workspace'): readonly string[] {
    return kind === 'root' ? TEMPLATE_TRACKED_FOLDERS : GUIDELINE_FOLDERS;
}

export type GuidelineFileState = 'new' | 'same' | 'update' | 'changedLocally' | 'unknown';
export type GuidelineUpdateMode = 'keepMine' | 'overwriteAll' | 'overwriteAllDeleteUnknown';
export type GuidelineAction = 'write' | 'skip' | 'delete' | 'none';

export interface GuidelineFilePlan {
    /** Relative to the level's folder, `/`-separated. */
    path: string;
    state: GuidelineFileState;
    action: GuidelineAction;
    /** An unknown file the record says the template once wrote, unchanged since: the template no longer carries it. */
    retired?: true;
}

/** What `.tom/workspace_template_files.json` holds. */
export interface TemplateFilesManifest {
    version: 1;
    /** The template version the last write came from (`root/.tom/workspace_template.json`), when known. */
    templateVersion?: number;
    /** Path (relative to the level's folder) → the SHA-256 of the content the template wrote there. */
    files: Record<string, string>;
}

export function sha256(data: Buffer | string): string {
    return createHash('sha256').update(data).digest('hex');
}

/** Whether `rel` lies in one of `folders` (default: the guidelines folders): a file below it, not the folder. */
export function isGuidelinePath(rel: string, folders: readonly string[] = GUIDELINE_FOLDERS): boolean {
    if (rel.endsWith('/')) { return false; }
    return folders.some((f) => rel.startsWith(`${f}/`) && rel.length > f.length + 1);
}

/** The action a file in `state` gets in `mode`. */
export function actionFor(state: GuidelineFileState, mode: GuidelineUpdateMode): GuidelineAction {
    switch (state) {
        case 'new':
        case 'update':
            return 'write';
        case 'same':
            return 'none';
        case 'changedLocally':
            return mode === 'keepMine' ? 'skip' : 'write';
        case 'unknown':
            return mode === 'overwriteAllDeleteUnknown' ? 'delete' : 'none';
    }
}

/**
 * The plan for one level: `template` the guideline files of the level's part (relative path → content as it would
 * be written), `local` the guideline files the level's folder holds now, `manifest` its record (undefined: none).
 * Sorted by path.
 */
export function planGuidelineUpdate(
    template: ReadonlyMap<string, Buffer>,
    local: ReadonlyMap<string, Buffer>,
    manifest: TemplateFilesManifest | undefined,
    mode: GuidelineUpdateMode,
): GuidelineFilePlan[] {
    const plans: GuidelineFilePlan[] = [];
    for (const [rel, data] of template) {
        const mine = local.get(rel);
        let state: GuidelineFileState;
        if (!mine) { state = 'new'; } else if (mine.equals(data)) { state = 'same'; } else if (manifest?.files[rel] === sha256(mine)) { state = 'update'; } else { state = 'changedLocally'; }
        plans.push({ path: rel, state, action: actionFor(state, mode) });
    }
    for (const [rel, mine] of local) {
        if (template.has(rel)) { continue; }
        const retired = manifest?.files[rel] === sha256(mine);
        plans.push({ path: rel, state: 'unknown', action: actionFor('unknown', mode), ...(retired ? { retired: true as const } : {}) });
    }
    return plans.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The plans counted per state and per action. */
export function planCounts(plans: readonly GuidelineFilePlan[]): Record<GuidelineFileState | GuidelineAction, number> {
    const out = { new: 0, same: 0, update: 0, changedLocally: 0, unknown: 0, write: 0, skip: 0, delete: 0, none: 0 };
    for (const p of plans) { out[p.state]++; out[p.action]++; }
    return out;
}

/** The record after an update: the files written get the template's hash, the deleted ones are dropped. */
export function manifestAfter(
    before: TemplateFilesManifest | undefined,
    written: ReadonlyMap<string, Buffer>,
    deleted: readonly string[],
    templateVersion?: number,
): TemplateFilesManifest {
    const files: Record<string, string> = { ...(before?.files ?? {}) };
    for (const [rel, data] of written) { files[rel] = sha256(data); }
    for (const rel of deleted) { delete files[rel]; }
    const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return { version: 1, ...(templateVersion !== undefined ? { templateVersion } : before?.templateVersion !== undefined ? { templateVersion: before.templateVersion } : {}), files: sorted };
}

/** A record read back; undefined when it is not one. */
export function parseManifest(text: string | undefined): TemplateFilesManifest | undefined {
    if (!text) { return undefined; }
    try {
        const v = JSON.parse(text) as Partial<TemplateFilesManifest>;
        if (v?.version !== 1 || typeof v.files !== 'object' || v.files === null) { return undefined; }
        return { version: 1, ...(typeof v.templateVersion === 'number' ? { templateVersion: v.templateVersion } : {}), files: v.files as Record<string, string> };
    } catch { return undefined; }
}

/** One level as the report shows it. */
export interface GuidelineLevelReport {
    label: string;
    dir: string;
    plans: GuidelineFilePlan[];
    manifestFound: boolean;
}

const STATE_TEXT: Record<GuidelineFileState, string> = {
    new: 'New in the template',
    update: 'Newer in the template (you have not changed yours)',
    changedLocally: 'Changed by you (or no record of what the template wrote)',
    unknown: 'Not in the template',
    same: 'Up to date',
};

const ACTION_TEXT: Record<GuidelineAction, string> = { write: 'written', skip: '**kept — yours**', delete: '**deleted**', none: 'left as it is' };

/** The analysis as Markdown: per level, what each file is and what the chosen mode does with it. */
export function guidelineUpdateReport(levels: readonly GuidelineLevelReport[], mode: GuidelineUpdateMode): string {
    const modeText: Record<GuidelineUpdateMode, string> = {
        keepMine: 'Update, keeping the files you changed',
        overwriteAll: 'Overwrite all with the template',
        overwriteAllDeleteUnknown: 'Overwrite all, and delete the guidelines the template does not have',
    };
    const out: string[] = ['# Update the workspace guidelines and skills', '', `Shown for: **${modeText[mode]}**. Nothing is written until you choose.`, ''];
    for (const level of levels) {
        const c = planCounts(level.plans);
        out.push(`## ${level.label}`, '', `\`${level.dir}\``, '');
        out.push(`${c.write} to write, ${c.skip} of yours kept, ${c.delete} to delete, ${c.same} up to date, ${c.unknown} not in the template.`, '');
        if (!level.manifestFound) {
            out.push('> ⚠️ This folder has no record of what the template wrote (`.tom/workspace_template_files.json`): every file that differs from the template counts as yours and is kept unless you overwrite all. The update writes the record.', '');
        }
        if (c.changedLocally > 0 && mode !== 'keepMine') {
            out.push(`> ⚠️ ${c.changedLocally} file(s) you changed will be overwritten.`, '');
        }
        for (const state of ['changedLocally', 'update', 'new', 'unknown'] as GuidelineFileState[]) {
            const rows = level.plans.filter((p) => p.state === state);
            if (!rows.length) { continue; }
            out.push(`### ${STATE_TEXT[state]} (${rows.length})`, '', '| File | Then |', '| --- | --- |');
            for (const r of rows) { out.push(`| \`${r.path}\`${r.retired ? ' (the template no longer carries it)' : ''} | ${ACTION_TEXT[r.action]} |`); }
            out.push('');
        }
    }
    return `${out.join('\n').trimEnd()}\n`;
}
