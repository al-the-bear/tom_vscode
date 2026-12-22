/**
 * A todo's packages: `scope.projects`, the packages it touches, each a full project name as the project listing has it (services/workspaceProjects.ts). The todo tools resolve them
 * against the listing of the workspace folder the quest is bound to and warn — never refuse — about a name the
 * listing does not have or has more than once; the todo panel's project picker offers the listed names.
 *
 * Pure: the listing is passed in. vscode-free.
 */

import { projectByName } from '../services/projectLookups';
import type { WorkspaceProject } from '../services/workspaceProjects';

/** The scope key that holds project names. */
export interface TodoScopeProjects {
    projects?: unknown;
}

/** The project names a scope gives (`scope.projects`), each once, blanks dropped. */
export function scopeProjectNames(scope: TodoScopeProjects | null | undefined): string[] {
    if (!scope || typeof scope !== 'object') { return []; }
    const names: string[] = [];
    const add = (v: unknown): void => {
        const name = typeof v === 'string' ? v.trim() : '';
        if (name && !names.includes(name)) { names.push(name); }
    };
    if (Array.isArray(scope.projects)) { scope.projects.forEach(add); }
    return names;
}

/**
 * Why a todo tool refuses [scope]: it holds the retired `scope.project` (01a_cex8b, `_ai` format version 16), which
 * nothing reads any more; undefined when it does not.
 */
export function retiredScopeProjectError(scope: unknown): string | undefined {
    if (!scope || typeof scope !== 'object' || !Object.prototype.hasOwnProperty.call(scope, 'project')) { return undefined; }
    return '`scope.project` is retired: name the project in `scope.projects` (the packages the todo touches), e.g. {"projects": ["tom_core"]}.';
}

/** How each name of a scope resolves against the listing. */
export interface ScopeProjectsCheck {
    /** Names the listing does not have. */
    unknown: string[];
    /** Names the listing has more than once, with the candidates' paths. */
    ambiguous: Array<{ name: string; paths: string[] }>;
}

/** The names of [scope] checked against [projects]. */
export function checkScopeProjects(scope: TodoScopeProjects | null | undefined, projects: readonly WorkspaceProject[]): ScopeProjectsCheck {
    const result: ScopeProjectsCheck = { unknown: [], ambiguous: [] };
    for (const name of scopeProjectNames(scope)) {
        const found = projectByName(projects, name);
        if (found.kind === 'unknown') { result.unknown.push(name); }
        if (found.kind === 'ambiguous') { result.ambiguous.push({ name, paths: found.candidates.map((p) => p.path) }); }
    }
    return result;
}

/**
 * The warning a todo tool answers for [scope]'s names, or undefined when each names one listed project: one sentence
 * per unknown name and per ambiguous one (with the candidates' paths). [where] names the listing (its root).
 */
export function scopeProjectsWarning(scope: TodoScopeProjects | null | undefined, projects: readonly WorkspaceProject[], where: string): string | undefined {
    const check = checkScopeProjects(scope, projects);
    const parts = [
        ...check.unknown.map((n) => `scope project "${n}" is not in the project listing of ${where} (a full project name, as tomAi_listProjects answers it; or a project not cloned on this machine)`),
        ...check.ambiguous.map((a) => `scope project "${a.name}" names ${a.paths.length} projects of ${where} (${a.paths.join(', ')}): the todo claims all of them`),
    ];
    return parts.length ? `${parts.join('; ')}.` : undefined;
}

/** One entry of the todo panel's project picker. */
export interface ProjectPickerChoice {
    name: string;
    path: string;
    language: string;
    /** Another listed project has the same name: the picker shows the path to tell them apart. */
    duplicate: boolean;
}

/** The picker's entries: every listed project by name, then path; duplicates marked. */
export function projectPickerChoices(projects: readonly WorkspaceProject[]): ProjectPickerChoice[] {
    const counts = new Map<string, number>();
    for (const p of projects) { counts.set(p.name, (counts.get(p.name) ?? 0) + 1); }
    return [...projects]
        .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
        .map((p) => ({ name: p.name, path: p.path, language: p.language, duplicate: (counts.get(p.name) ?? 0) > 1 }));
}
