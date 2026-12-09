/**
 * What-changed prompts and done notifications to the quest keeper (collab_execution 02_cex5, pe BP-23): one
 * mechanism.
 *
 * - **Where:** a what-changed prompt is an item of the informed session (`keeperKind: what-changed`), queued at the
 *   front of the hidden `quest-keeper` lane; it asks for a one-line acknowledgement. While one waits (pending, not
 *   yet sending) a new event is added to it instead of queuing another: the waiting events are **combined**. The
 *   items based on the informed session wait for it (services/questKeeper.ts), and a compaction follows it.
 * - **Triggers and defaults** (`questKeeperNotifications`): `finishedTodo` (on) — a todo completed; `finishedGroup`
 *   (off) — a group todo completed; `releasePhaseFinished` (on) — the release todo's process completed a phase;
 *   `releaseTagged` (on) — the release step tagged the version; `merge` (off) — a merge into a followed branch;
 *   `enabled` switches them all. "Finished" means `completed`: a cancelled todo sends nothing.
 * - **A todo** completed by hand (no queue item) is reported with "no commits recorded"; otherwise its commits are
 *   those since its item started, per repository, else since the last what-changed prompt. A todo inside a group
 *   whose entry is in the same prompt is listed once, with the group. The todos of a process step's own walk (an
 *   item marked `processItem`) send nothing one by one: the walk's end sends one prompt listing them (DP-202).
 * - **Which quests:** a todo, a group and a release phase reach the quest they belong to; a merge and a tag reach
 *   the quests whose default resources name the repository and the quest that did the work.
 * - **Not here:** flow-status changes and dependency events go to the release's `release_master` (event routing,
 *   02b_rcy6), never to the quest keeper.
 *
 * vscode-free: the window's parts come through {@link WhatChangedPort}.
 */

/** The triggers. */
export type WhatChangedTrigger = 'finishedTodo' | 'finishedGroup' | 'releasePhaseFinished' | 'releaseTagged' | 'merge';

/** The switches: the master and one per trigger. */
export type WhatChangedSettings = { enabled: boolean } & Record<WhatChangedTrigger, boolean>;

/** The defaults (pe DP-20). */
export const WHAT_CHANGED_DEFAULTS: Readonly<WhatChangedSettings> = {
    enabled: true, finishedTodo: true, finishedGroup: false, releasePhaseFinished: true, releaseTagged: true, merge: false,
};

/** The switches from the layers, lowest first (workspace, then quest): each set key of a later layer wins. */
export function effectiveWhatChangedSettings(...layers: Array<Partial<Record<string, unknown>> | undefined>): WhatChangedSettings {
    const out: WhatChangedSettings = { ...WHAT_CHANGED_DEFAULTS };
    for (const layer of layers) {
        if (!layer || typeof layer !== 'object') { continue; }
        for (const key of Object.keys(out) as Array<keyof WhatChangedSettings>) {
            if (typeof layer[key] === 'boolean') { out[key] = layer[key] as boolean; }
        }
    }
    return out;
}

/** A repository's commits in the range, one line each (`<sha> <subject>`). */
export interface RepoCommits {
    repository: string;
    commits: string[];
}

/** What happened. */
export type WhatChangedEvent =
    | {
        kind: 'finishedTodo'; quest: string; todoId: string; title: string;
        /** The groups it is a member of. */
        groups?: string[];
        /** No queue item completed it (the todo panel, a file edit): no commits recorded. */
        byHand?: boolean;
        commits?: RepoCommits[];
        /** The release and phase it belongs to, where there is one. */
        release?: string; phase?: string;
    }
    | { kind: 'finishedGroup'; quest: string; groupId: string; title: string; members: Array<{ id: string; status: string }>; commits?: RepoCommits[] }
    | { kind: 'releasePhaseFinished'; quest: string; release: string; phase: string; releaseTodo: string }
    | { kind: 'releaseTagged'; quest: string; release: string; tag: string; repository: string }
    | { kind: 'merge'; quest: string; repository: string; branch: string; commits: string[] }
    /** Not the quest keeper's: routed to the release's release_master (02b_rcy6). */
    | { kind: 'flowStatus' | 'dependency'; quest: string; release?: string; detail: string };

/** The lines of one event in a prompt. */
export function whatChangedEntry(e: WhatChangedEvent): string {
    const commits = (list: RepoCommits[] | undefined, byHand?: boolean): string[] => {
        if (byHand) { return ['  - no commits recorded (completed by hand)']; }
        const repos = (list ?? []).filter((r) => r.commits.length);
        if (!repos.length) { return ['  - no commits']; }
        return repos.flatMap((r) => [`  - ${r.repository}:`, ...r.commits.map((c) => `    - ${c}`)]);
    };
    switch (e.kind) {
        case 'finishedTodo':
            return [
                `- **Todo completed:** \`${e.todoId}\` — ${e.title}`
                    + (e.groups?.length ? ` (group ${e.groups.map((g) => `\`${g}\``).join(', ')})` : '')
                    + (e.release ? ` (release ${e.release}${e.phase ? `, phase ${e.phase}` : ''})` : ''),
                ...commits(e.commits, e.byHand),
            ].join('\n');
        case 'finishedGroup':
            return [
                `- **Group completed:** \`${e.groupId}\` — ${e.title}`,
                ...e.members.map((m) => `  - \`${m.id}\`: ${m.status}`),
                ...commits(e.commits),
            ].join('\n');
        case 'releasePhaseFinished':
            return `- **Release phase finished:** release ${e.release}, phase ${e.phase} (release todo \`${e.releaseTodo}\`)`;
        case 'releaseTagged':
            return `- **Release tagged:** release ${e.release}, tag \`${e.tag}\` in ${e.repository}`;
        case 'merge':
            return [`- **Merged into ${e.branch}** in ${e.repository}:`, ...(e.commits.length ? e.commits.map((c) => `  - ${c}`) : ['  - no commits'])].join('\n');
        default:
            return `- ${e.kind}: ${e.detail}`;
    }
}

/** The events of one prompt, combined: a todo whose group is in it too is listed once, with the group. */
export function combineEvents(events: readonly WhatChangedEvent[]): WhatChangedEvent[] {
    const groupMembers = new Set(events.flatMap((e) => (e.kind === 'finishedGroup' ? e.members.map((m) => m.id) : [])));
    const seen = new Set<string>();
    return events.filter((e) => {
        if (e.kind === 'finishedTodo') {
            if (groupMembers.has(e.todoId) || seen.has(`todo:${e.todoId}`)) { return false; }
            seen.add(`todo:${e.todoId}`);
        }
        if (e.kind === 'finishedGroup') {
            if (seen.has(`group:${e.groupId}`)) { return false; }
            seen.add(`group:${e.groupId}`);
        }
        return true;
    });
}

/** The prompt for `events` (combined); `walk`: the end of a process step's own walk. */
export function whatChangedPrompt(quest: string, events: readonly WhatChangedEvent[], walk?: string): string {
    const combined = combineEvents(events);
    return [
        walk
            ? `What changed in the quest \`${quest}\`: the walk of the process item ${walk} ended. Its todos:`
            : `What changed in the quest \`${quest}\`:`,
        '',
        ...combined.map(whatChangedEntry),
        '',
        'Take it in for the quest\'s status. Answer with one line of acknowledgement.',
    ].join('\n');
}

/** The trigger of an event; undefined for the events that are not the quest keeper's. */
export function triggerOf(e: WhatChangedEvent): WhatChangedTrigger | undefined {
    return e.kind === 'flowStatus' || e.kind === 'dependency' ? undefined : e.kind;
}

/** The quests an event reaches: its own; a merge and a tag also every quest whose default resources name the repository. */
export function recipientsOf(e: WhatChangedEvent, questsNaming: (repository: string) => string[]): string[] {
    const out = [e.quest];
    if (e.kind === 'merge' || e.kind === 'releaseTagged') {
        for (const q of questsNaming(e.repository)) { if (!out.includes(q)) { out.push(q); } }
    }
    return out;
}

/** What is stored between events on this host. */
export interface WhatChangedState {
    /** The what-changed item still waiting, with the events it holds. */
    open?: { itemId: string; events: WhatChangedEvent[] };
    /** The events of process items' walks, by item id, sent at the walk's end. */
    walks: Record<string, WhatChangedEvent[]>;
    /** When the last what-changed prompt was queued: the commit range of a todo without an item. */
    lastPromptAt?: string;
}

/** What the mechanism needs of the window. */
export interface WhatChangedPort {
    quest(): string;
    /** The switches; `run`: the run the event happened in (a process item's settings override them there, 04_cex7). */
    settings(run?: string): WhatChangedSettings;
    readState(): WhatChangedState;
    writeState(state: WhatChangedState): void;
    /** The status of queue item `id` (undefined: gone). */
    itemStatus(id: string): string | undefined;
    /** Queue a what-changed item at the front of the quest-keeper lane. */
    enqueue(text: string): Promise<{ id: string }>;
    /** Rewrite a waiting item's text; false when it is no longer pending. */
    updateText(id: string, text: string): Promise<boolean>;
    /** Deliver a what-changed prompt to another quest's quest-keeper lane (its inbox). */
    postToQuest(quest: string, text: string): void;
    /** The quests whose default resources name `repository`. */
    questsNaming(repository: string): string[];
    now(): Date;
    log(line: string): void;
}

/** What `notify` did. */
export type WhatChangedResult =
    | { sent: true; itemId: string; combined: boolean; otherQuests: string[] }
    | { sent: false; reason: string; heldForWalk?: string; otherQuests?: string[] };

export class WhatChanged {
    constructor(private readonly port: WhatChangedPort) {}

    /** The start of a todo's commit range when no item started it: the last what-changed prompt. */
    lastPromptAt(): string | undefined {
        return this.port.readState().lastPromptAt;
    }

    /**
     * An event happened. `processItem`: the process item whose walk completed the todo — held for the walk's end.
     */
    async notify(event: WhatChangedEvent, ctx: { processItem?: string; run?: string } = {}): Promise<WhatChangedResult> {
        const trigger = triggerOf(event);
        if (!trigger) { return { sent: false, reason: `a ${event.kind} event goes to the release's release_master, not to the quest keeper` }; }
        const settings = this.port.settings(ctx.run);
        if (!settings.enabled) { return { sent: false, reason: 'questKeeperNotifications.enabled is off' }; }
        if (!settings[trigger]) { return { sent: false, reason: `questKeeperNotifications.${trigger} is off` }; }
        const own = this.port.quest();
        const others = recipientsOf(event, (r) => this.port.questsNaming(r)).filter((q) => q !== own);
        for (const q of others) { this.port.postToQuest(q, whatChangedPrompt(q, [event])); }
        if (event.quest !== own) {
            return others.length ? { sent: false, reason: 'delivered to other quests only', otherQuests: others } : { sent: false, reason: `not this window's quest (${event.quest})` };
        }
        if (ctx.processItem && event.kind === 'finishedTodo') {
            const state = this.port.readState();
            state.walks[ctx.processItem] = [...(state.walks[ctx.processItem] ?? []), event];
            this.port.writeState(state);
            return { sent: false, reason: 'held for the end of the process item\'s walk', heldForWalk: ctx.processItem, otherQuests: others };
        }
        const result = await this.add([event]);
        return { ...result, otherQuests: others };
    }

    /** A process item's walk ended: its todos in one prompt (none: nothing). */
    async walkEnded(processItem: string): Promise<WhatChangedResult> {
        const state = this.port.readState();
        const events = state.walks[processItem];
        if (!events?.length) { return { sent: false, reason: 'the walk completed no todo' }; }
        delete state.walks[processItem];
        this.port.writeState(state);
        // The walk's prompt is its own: not added to another waiting prompt.
        const now = this.port.now().toISOString();
        const item = await this.port.enqueue(whatChangedPrompt(this.port.quest(), events, processItem));
        const after = this.port.readState();
        after.lastPromptAt = now;
        this.port.writeState(after);
        this.port.log(`What changed: walk of ${processItem} — ${events.length} todo(s) in ${item.id}`);
        return { sent: true, itemId: item.id, combined: false, otherQuests: [] };
    }

    /** Add `events` to the waiting prompt, or queue a new one. */
    private async add(events: WhatChangedEvent[]): Promise<{ sent: true; itemId: string; combined: boolean }> {
        const state = this.port.readState();
        const now = this.port.now().toISOString();
        const open = state.open && this.port.itemStatus(state.open.itemId) === 'pending' ? state.open : undefined;
        if (open) {
            const all = [...open.events, ...events];
            if (await this.port.updateText(open.itemId, whatChangedPrompt(this.port.quest(), all))) {
                state.open = { itemId: open.itemId, events: all };
                state.lastPromptAt = now;
                this.port.writeState(state);
                this.port.log(`What changed: combined into ${open.itemId} (${combineEvents(all).length} entries)`);
                return { sent: true, itemId: open.itemId, combined: true };
            }
        }
        const item = await this.port.enqueue(whatChangedPrompt(this.port.quest(), events));
        const fresh = this.port.readState();
        fresh.open = { itemId: item.id, events };
        fresh.lastPromptAt = now;
        this.port.writeState(fresh);
        this.port.log(`What changed: ${item.id} queued`);
        return { sent: true, itemId: item.id, combined: false };
    }
}

/** A state read from a file, made whole. */
export function normalizeWhatChangedState(raw: unknown): WhatChangedState {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<WhatChangedState>;
    return {
        ...(r.open && typeof r.open.itemId === 'string' && Array.isArray(r.open.events) ? { open: r.open } : {}),
        walks: r.walks && typeof r.walks === 'object' ? r.walks : {},
        ...(typeof r.lastPromptAt === 'string' ? { lastPromptAt: r.lastPromptAt } : {}),
    };
}
