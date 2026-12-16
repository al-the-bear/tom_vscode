/* eslint-disable @typescript-eslint/naming-convention -- the chat variables' names and the todo schema's keys */
/**
 * Where a prompt came from and the process it runs through (collab_execution 09_cex9, the prompt quality assurance).
 * Pure.
 *
 * - **The origin** ({@link PromptOrigin}): the chat settings a prompt travels with — its run, session (and the base of
 *   a fresh one), whether it was fresh, the profile, the template, the role, the guideline choices, the mode (`now`: a
 *   chat Send run at once; `when-reached`: queued) and the queue place of the button used (`end`, `top`, `next`). The
 *   panel and the queue set it on the item; while the item is sent it is the run's chat variables `prompt-origin-*`
 *   ({@link promptOriginVariables}), which a prompt process reads.
 * - **The item process** ({@link ItemProcess}): the prompt process a queue item runs through (set by the extension),
 *   shown as a line in the queue editor and the chat panel's queue list naming the process and, once filed, what its
 *   turn filed ({@link itemProcessFiled}): the candidates and their candidates group, the groups, and the release todo
 *   the filed work went into — the todos whose `filed_by.item` names the item.
 */

export type PromptOriginMode = 'now' | 'when-reached';
export type PromptOriginPlace = 'end' | 'top' | 'next';

export interface PromptOrigin {
    run: string;
    /** The session the prompt was sent in (`<name>@<run>`), or the fresh one. */
    session?: string;
    /** The session a fresh one was based on. */
    baseSession?: string;
    fresh?: boolean;
    profile?: string;
    template?: string;
    role?: string;
    guidelines?: Record<string, string | string[]>;
    mode: PromptOriginMode;
    place?: PromptOriginPlace;
}

/** The chat variables, in order. */
export const PROMPT_ORIGIN_VARIABLES = [
    'prompt-origin-run', 'prompt-origin-session', 'prompt-origin-base-session', 'prompt-origin-fresh', 'prompt-origin-profile',
    'prompt-origin-template', 'prompt-origin-role', 'prompt-origin-guidelines', 'prompt-origin-mode', 'prompt-origin-place',
] as const;

/** The origin as the run's chat variables (an unset part is the empty string; the guideline choices as JSON). */
export function promptOriginVariables(o: PromptOrigin): Record<string, string> {
    return {
        'prompt-origin-run': o.run,
        'prompt-origin-session': o.session ?? '',
        'prompt-origin-base-session': o.baseSession ?? '',
        'prompt-origin-fresh': o.fresh ? 'true' : 'false',
        'prompt-origin-profile': o.profile ?? '',
        'prompt-origin-template': o.template ?? '',
        'prompt-origin-role': o.role ?? '',
        'prompt-origin-guidelines': o.guidelines && Object.keys(o.guidelines).length ? JSON.stringify(o.guidelines) : '',
        'prompt-origin-mode': o.mode,
        'prompt-origin-place': o.place ?? '',
    };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** An origin read back from the queue file (`prompt-origin`), or undefined. */
export function parsePromptOrigin(raw: unknown): PromptOrigin | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    const r = raw as Record<string, unknown>;
    const run = str(r.run);
    const mode = r.mode === 'now' || r.mode === 'when-reached' ? r.mode : undefined;
    if (!run || !mode) { return undefined; }
    const place = r.place === 'end' || r.place === 'top' || r.place === 'next' ? r.place : undefined;
    const guidelines = r.guidelines && typeof r.guidelines === 'object' && !Array.isArray(r.guidelines) ? r.guidelines as Record<string, string | string[]> : undefined;
    return {
        run, mode,
        ...(str(r.session) ? { session: str(r.session)! } : {}),
        ...(str(r['base-session']) ? { baseSession: str(r['base-session'])! } : {}),
        ...(r.fresh === true ? { fresh: true } : {}),
        ...(str(r.profile) ? { profile: str(r.profile)! } : {}),
        ...(str(r.template) ? { template: str(r.template)! } : {}),
        ...(str(r.role) ? { role: str(r.role)! } : {}),
        ...(guidelines && Object.keys(guidelines).length ? { guidelines } : {}),
        ...(place ? { place } : {}),
    };
}

/** The origin as the queue file writes it. */
export function promptOriginToYaml(o: PromptOrigin): Record<string, unknown> {
    return {
        run: o.run, mode: o.mode,
        ...(o.session ? { session: o.session } : {}),
        ...(o.baseSession ? { 'base-session': o.baseSession } : {}),
        ...(o.fresh ? { fresh: true } : {}),
        ...(o.profile ? { profile: o.profile } : {}),
        ...(o.template ? { template: o.template } : {}),
        ...(o.role ? { role: o.role } : {}),
        ...(o.guidelines && Object.keys(o.guidelines).length ? { guidelines: o.guidelines } : {}),
        ...(o.place ? { place: o.place } : {}),
    };
}

/** The prompt process a queue item runs through. */
export interface ItemProcess {
    process: string;
    mode: PromptOriginMode;
}

/** An item process read back from the queue file (`item-process`), or undefined. */
export function parseItemProcess(raw: unknown): ItemProcess | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    const r = raw as Record<string, unknown>;
    const process = str(r.process);
    if (!process) { return undefined; }
    return { process, mode: r.mode === 'now' ? 'now' : 'when-reached' };
}

/** A todo as the filed summary reads it. */
export interface FiledTodo {
    id: string;
    status?: string;
    group_kind?: string;
    comprised_of?: string[];
    filed_by?: { item?: string };
}

/** What an item's turn filed. */
export interface ItemFiled {
    candidates: string[];
    /** The candidates group the candidates are members of. */
    candidatesGroup?: string;
    groups: string[];
    /** The release todo the filed groups went into. */
    releaseTodo?: string;
}

const NOT_WORK_GROUP = new Set(['candidates', 'change_set', 'release', 'release_phase']);

/**
 * What item `itemId` filed among `todos` (the quest's live todos): the todos whose `filed_by.item` names it — the
 * candidates (members of a `candidates` group, the group named), the groups (an ordinary group), and the release todo
 * whose release phase todos hold a filed group. Empty lists when it filed nothing.
 */
export function itemProcessFiled(itemId: string, todos: readonly FiledTodo[]): ItemFiled {
    const filed = todos.filter((t) => t.filed_by?.item === itemId);
    const parentOf = (id: string, kind?: string): FiledTodo | undefined =>
        todos.find((g) => (g.comprised_of ?? []).includes(id) && (kind === undefined || g.group_kind === kind));
    const out: ItemFiled = { candidates: [], groups: [] };
    for (const t of filed) {
        const candidates = parentOf(t.id, 'candidates');
        if (candidates) {
            out.candidates.push(t.id);
            out.candidatesGroup ??= candidates.id;
            continue;
        }
        if (t.status === 'group' && !NOT_WORK_GROUP.has(t.group_kind ?? '')) {
            out.groups.push(t.id);
            const phase = parentOf(t.id, 'release_phase');
            const release = phase ? parentOf(phase.id, 'release') : parentOf(t.id, 'release');
            if (release) { out.releaseTodo ??= release.id; }
        }
    }
    return out;
}

/** The item process line: the process, its mode and, once filed, what it filed. */
export function itemProcessLine(p: ItemProcess, filed?: ItemFiled): string {
    const parts = [`process ${p.process} (${p.mode === 'now' ? 'now' : 'when reached'})`];
    if (filed?.candidates.length) { parts.push(`candidates ${filed.candidates.join(', ')}${filed.candidatesGroup ? ` in ${filed.candidatesGroup}` : ''}`); }
    if (filed?.groups.length) { parts.push(`groups ${filed.groups.join(', ')}`); }
    if (filed?.releaseTodo) { parts.push(`release todo ${filed.releaseTodo}`); }
    return parts.join(' · ');
}

/** A process as the *now* path reads it: its phases, steps and sub-steps. */
export interface NowProcess {
    id: string;
    phases: ReadonlyArray<{ steps: ReadonlyArray<{ prompt?: string; substeps?: readonly unknown[] }> }>;
}

/**
 * The prompt a *now* Send of a chat-prompt process sends (09_cex9): the process's one step prompt, when the process
 * is a single-prompt process (one phase, one step without sub-steps, with a prompt); undefined otherwise — the Send
 * then goes the *when reached* way, where the queue runs every step.
 */
export function singleStepPrompt(def: NowProcess | undefined): string | undefined {
    if (!def || def.phases.length !== 1 || def.phases[0].steps.length !== 1) { return undefined; }
    const step = def.phases[0].steps[0];
    if (step.substeps?.length || !step.prompt?.trim()) { return undefined; }
    return step.prompt;
}
