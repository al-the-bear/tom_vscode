/**
 * The progress of "@T: Setup New Workspace Folder" (vscimpb204a): the user's choices and each step done, written
 * as the setup goes, so a setup that was interrupted (the window reloaded or closed, a clone failed) can be
 * continued at the next start of the command — or forgotten.
 *
 * The file is local to this machine: the extension's global storage (`setup_progress.json`), never a workspace
 * file. The setup writes it from its first choice on and deletes it when it ends: finished, cancelled, or a dialog
 * closed. Only an interruption or a failed step leaves it, with the step's error.
 *
 * vscode-free; a store without a file keeps nothing (the setup then cannot be continued).
 */

import * as fs from 'fs';
import * as path from 'path';

import type { SetupKind } from './workspaceSetup';
import type { AiSource, CloneSource } from './workspaceClone';

/** The file's name in the extension's global storage. */
export const SETUP_PROGRESS_FILE = 'setup_progress.json';

/** What the user chose; a choice not made yet is absent. */
export interface SetupChoices {
    kind?: SetupKind;
    folder?: string;
    /** The first workspace folder's name below a new root. */
    workspaceName?: string;
    ai?: AiSource;
    clone?: CloneSource;
    /** The repo-based quests to check out (a workspace clone). */
    quests?: string[];
    /** The repositories of the list to clone (a workspace clone). */
    repos?: string[];
}

export interface SetupProgress {
    version: 1;
    startedAt: string;
    updatedAt: string;
    choices: SetupChoices;
    /** The steps done, in order (`unpack:<folder>`, `agentState`, `rootClone`, `quest:<id>`, `repo:<path>`, ...). */
    done: string[];
    /** The error of the step that failed last. */
    lastError?: string;
}

/** Read a progress file's text; undefined when it is none. */
export function parseSetupProgress(text: string | undefined): SetupProgress | undefined {
    if (!text) { return undefined; }
    try {
        const v = JSON.parse(text) as Partial<SetupProgress>;
        if (v?.version !== 1 || !v.choices || typeof v.choices !== 'object' || !Array.isArray(v.done)) { return undefined; }
        return {
            version: 1,
            startedAt: typeof v.startedAt === 'string' ? v.startedAt : '',
            updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '',
            choices: v.choices,
            done: v.done.filter((d): d is string => typeof d === 'string'),
            ...(typeof v.lastError === 'string' ? { lastError: v.lastError } : {}),
        };
    } catch { return undefined; }
}

/** The setup's progress, kept in `file` (none: kept in memory only). */
export class SetupProgressStore {
    private state: SetupProgress | undefined;

    constructor(private readonly file: string | undefined, private readonly now: () => Date = () => new Date()) {}

    /** The progress an earlier setup left; undefined when none. */
    read(): SetupProgress | undefined {
        if (!this.file) { return undefined; }
        try { return parseSetupProgress(fs.readFileSync(this.file, 'utf8')); } catch { return undefined; }
    }

    /** Go on from `progress` (a setup continued), or start empty. */
    begin(progress?: SetupProgress): void {
        const at = this.now().toISOString();
        this.state = progress
            ? { ...progress, choices: { ...progress.choices }, done: [...progress.done] }
            : { version: 1, startedAt: at, updatedAt: at, choices: {}, done: [] };
    }

    get choices(): SetupChoices {
        return this.state?.choices ?? {};
    }

    /** Record a choice. */
    choose<K extends keyof SetupChoices>(key: K, value: SetupChoices[K]): void {
        if (!this.state) { this.begin(); }
        this.state!.choices[key] = value;
        this.write();
    }

    isDone(step: string): boolean {
        return this.state?.done.includes(step) ?? false;
    }

    /** Record a step done. */
    markDone(step: string): void {
        if (!this.state) { this.begin(); }
        if (!this.state!.done.includes(step)) { this.state!.done.push(step); }
        delete this.state!.lastError;
        this.write();
    }

    /** Record why a step failed; the progress stays, to be continued. */
    fail(error: string): void {
        if (!this.state) { this.begin(); }
        this.state!.lastError = error;
        this.write();
    }

    /** The setup ended: the progress is deleted. */
    forget(): void {
        this.state = undefined;
        if (this.file) { fs.rmSync(this.file, { force: true }); }
    }

    private write(): void {
        if (!this.file || !this.state) { return; }
        this.state.updatedAt = this.now().toISOString();
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(this.file, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8');
    }
}

const KIND_TEXT: Record<SetupKind, string> = {
    root: 'a new root with a first workspace folder',
    rootOnly: 'a new root alone',
    workspace: 'a workspace folder in an existing root',
    standalone: 'a standalone workspace folder',
    clone: 'a clone of a workspace',
};

/** The progress in lines, for the question whether to continue it. */
export function setupProgressSummary(p: SetupProgress): string[] {
    const c = p.choices;
    const lines = [`Setup: ${c.kind ? KIND_TEXT[c.kind] : '(not chosen yet)'}`];
    if (c.folder) { lines.push(`Folder: ${c.folder}`); }
    if (c.workspaceName) { lines.push(`Workspace folder: ${c.workspaceName}`); }
    if (c.clone) { lines.push(`Workspace from: ${c.clone.from === 'url' ? c.clone.url : c.clone.file}`); }
    if (c.ai) { lines.push(`Agent State: ${c.ai.kind === 'template' ? 'the template\'s' : c.ai.kind === 'clone' ? `a clone of ${c.ai.url}` : `a link to ${c.ai.target}`}`); }
    if (c.quests) { lines.push(`Quests: ${c.quests.length ? c.quests.join(', ') : '(none)'}`); }
    if (c.repos) { lines.push(`Repositories: ${c.repos.length}`); }
    lines.push(`Steps done: ${p.done.length ? p.done.join(', ') : '(none)'}`);
    if (p.lastError) { lines.push(`Stopped at: ${p.lastError}`); }
    if (p.updatedAt) { lines.push(`Last change: ${p.updatedAt}`); }
    return lines;
}
