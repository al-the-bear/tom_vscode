/**
 * Agent groups (collab_execution 07_cex1; the store: services/agentExchanges.ts). Pure.
 *
 * Runs on one machine talk to each other in groups, through each group's supervisor.
 *
 * - **A group** is a record of `collab/groups.json`: its quest, name, parent and supervisor (a run). It is found by
 *   {@link findGroup}: a release group by its name alone (`<product>@<version>` names one release), any other within
 *   its quest (every quest has its own `default`).
 * - **A run's home group** ({@link homeGroupOf}): its chat variable `agent-group`, else the release group of the release
 *   it works for ({@link workedRelease}: the release lane `rel-<product>-<x>_<y>_<z>` and a run whose sending item works
 *   on a todo of that release: `<product>@<version>`; a partner's run working a pointer of the release, whose record is
 *   the owning quest's: `<product>@<version>/<partner quest>`), else `default`. Its `agent-role` is `supervisor` while
 *   it supervises a group, else `collaborator` ({@link agentRoleOf}).
 * - **The release groups** ({@link releaseGroupRecords}): `<product>@<version>` holds the release lane, whose
 *   `release_master` supervises it; each partner working the release's pointers has the child group
 *   `<product>@<version>/<quest>`, supervised by the partner quest's `quest-master` run (which queues the pointer), with
 *   the release group as its parent. They are set up by the release start and each partner placement and taken down
 *   when the release ends or is withdrawn ({@link endedReleaseGroups}; tools/agent-collab-tools.ts
 *   setUpReleaseGroup, setUpPartnerGroup, takeDownReleaseGroups). Outside a release the quest's `quest-master` run
 *   supervises `default` ({@link defaultGroupRecord}). There are no feature groups.
 * - **Collaborators** of a group ({@link collaboratorsOf}): the runs whose home group it is, and the supervisor of each
 *   of its child groups; the supervisor itself is none.
 * - **The role rules** ({@link checkSend}): a collaborator sends only to its group's supervisor; a supervisor sends to
 *   any collaborator of a group it supervises; a group without a supervisor refuses every send.
 * - **One supervisor per group, one run may supervise several** ({@link groupsSupervisedBy}); a parent that would make a
 *   cycle is refused ({@link setGroupParent}); the group a call works in when it names none ({@link groupOfCall}).
 */

/** The group every run is in when nothing else places it. */
export const DEFAULT_AGENT_GROUP = 'default';

/** The chat variables that place a run. */
export const AGENT_GROUP_VARIABLE = 'agent-group';
export const AGENT_ROLE_VARIABLE = 'agent-role';

export type AgentRole = 'collaborator' | 'supervisor';

/** A run: `<quest>/<run>`. */
export interface AgentRunRef {
    quest: string;
    run: string;
}

/** A group's supervisor: the run, where it runs, since when. */
export interface AgentSupervisor extends AgentRunRef {
    window: string;
    session: string;
    since: string;
    /** The role it supervises in (`release_master`, `quest_master`, ...), when it has one. */
    role?: string;
}

export interface AgentGroup {
    /** The quest the group belongs to: a release group's is the release's quest. */
    quest: string;
    name: string;
    /** The parent group's name, found like the group itself (in the group's quest, or by its release name). */
    parent?: string;
    supervisor?: AgentSupervisor;
}

/** `collab/groups.json`. */
export interface AgentGroupsFile {
    format: 1;
    groups: AgentGroup[];
}

export const emptyAgentGroups = (): AgentGroupsFile => ({ format: 1, groups: [] });

/** A run as the rules see it: where it is and which group its chat variable names. */
export interface AgentMember extends AgentRunRef {
    /** Its home group's name ({@link homeGroupOf}). */
    group: string;
}

export const runText = (r: AgentRunRef): string => `${r.quest}/${r.run}`;
export const sameRun = (a: AgentRunRef | undefined, b: AgentRunRef | undefined): boolean => !!a && !!b && a.quest === b.quest && a.run === b.run;

/** `<quest>/<run>` read back; undefined when it is none. */
export function parseRunText(text: string): AgentRunRef | undefined {
    const slash = text.indexOf('/');
    if (slash <= 0 || slash === text.length - 1) { return undefined; }
    return { quest: text.slice(0, slash), run: text.slice(slash + 1) };
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** The group of release `<product>@<version>`. */
export const releaseGroupName = (release: string): string => release;

/** The child group of a partner quest working the release's pointers. */
export const partnerGroupName = (release: string, partnerQuest: string): string => `${release}/${partnerQuest}`;

export type AgentGroupKind =
    | { kind: 'default' }
    | { kind: 'release'; release: string }
    | { kind: 'partner'; release: string; partnerQuest: string }
    | { kind: 'other' };

/** What a group's name says. */
export function groupKindOf(name: string): AgentGroupKind {
    if (name === DEFAULT_AGENT_GROUP) { return { kind: 'default' }; }
    const m = /^([^@/\s]+@[^/\s]+)(?:\/([^/\s]+))?$/.exec(name);
    if (!m) { return { kind: 'other' }; }
    return m[2] ? { kind: 'partner', release: m[1], partnerQuest: m[2] } : { kind: 'release', release: m[1] };
}

/** Release groups are named across quests; every other group within its quest. */
const namedAcrossQuests = (name: string): boolean => groupKindOf(name).kind === 'release' || groupKindOf(name).kind === 'partner';

/** The group `name` as seen from `quest`. */
export function findGroup(file: AgentGroupsFile, quest: string, name: string): AgentGroup | undefined {
    return namedAcrossQuests(name) ? file.groups.find((g) => g.name === name) : file.groups.find((g) => g.quest === quest && g.name === name);
}

const sameGroup = (a: AgentGroup, b: AgentGroup): boolean => a.quest === b.quest && a.name === b.name;

/** A group's parent record; undefined at the top. */
export function parentOf(file: AgentGroupsFile, group: AgentGroup): AgentGroup | undefined {
    return group.parent ? findGroup(file, group.quest, group.parent) : undefined;
}

/** The groups whose parent is `group`. */
export function childGroupsOf(file: AgentGroupsFile, group: AgentGroup): AgentGroup[] {
    return file.groups.filter((g) => { const p = parentOf(file, g); return !!p && sameGroup(p, group); });
}

// ---------------------------------------------------------------------------
// Membership
// ---------------------------------------------------------------------------

/**
 * A run's home group: its `agent-group` variable when set; else, for a run working for a release, the release's group
 * (a partner's run: the release's child group of its quest); else `default`.
 */
export function homeGroupOf(run: { quest: string; variable?: string; release?: { release: string; quest: string } }): string {
    const own = run.variable?.trim();
    if (own) { return own; }
    if (run.release) {
        return run.release.quest === run.quest ? releaseGroupName(run.release.release) : partnerGroupName(run.release.release, run.quest);
    }
    return DEFAULT_AGENT_GROUP;
}

/**
 * The release a run works for, as its home group needs it: the release of its lane when the lane is a release lane;
 * else the release of the todo its sending item works on (a pointer resolved to its record, whose release is the
 * owning quest's). Undefined: the run works for no release.
 */
export function workedRelease(o: {
    quest: string;
    /** `<product>@<version>` of the run's lane when it is a release lane. */
    laneRelease?: string;
    /** The todo the run's sending item works on now. */
    currentTodo?: string;
    /** The release of a todo of `quest` (through a pointer): the release and the quest of its release todo. */
    releaseOfTodo(todo: string): { release: string; quest: string } | undefined;
}): { release: string; quest: string } | undefined {
    if (o.laneRelease) { return { release: o.laneRelease, quest: o.quest }; }
    return o.currentTodo ? o.releaseOfTodo(o.currentTodo) : undefined;
}

/** The groups `run` supervises. */
export function groupsSupervisedBy(file: AgentGroupsFile, run: AgentRunRef): AgentGroup[] {
    return file.groups.filter((g) => sameRun(g.supervisor, run));
}

/** `supervisor` while the run supervises a group, else `collaborator`. */
export function agentRoleOf(file: AgentGroupsFile, run: AgentRunRef): AgentRole {
    return groupsSupervisedBy(file, run).length ? 'supervisor' : 'collaborator';
}

/** The collaborators of `group`: the runs whose home group it is, and the supervisors of its child groups. */
export function collaboratorsOf(file: AgentGroupsFile, members: readonly AgentMember[], group: AgentGroup): AgentRunRef[] {
    const out: AgentRunRef[] = [];
    const add = (r: AgentRunRef): void => {
        if (sameRun(r, group.supervisor) || out.some((o) => sameRun(o, r))) { return; }
        out.push({ quest: r.quest, run: r.run });
    };
    for (const m of members) {
        const home = findGroup(file, m.quest, m.group);
        if (home && sameGroup(home, group)) { add(m); }
    }
    for (const child of childGroupsOf(file, group)) { if (child.supervisor) { add(child.supervisor); } }
    return out;
}

/** Whether `run` is a collaborator of `group`. */
export function isCollaborator(file: AgentGroupsFile, members: readonly AgentMember[], group: AgentGroup, run: AgentRunRef): boolean {
    return collaboratorsOf(file, members, group).some((c) => sameRun(c, run));
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export type AgentRuleRefusal =
    | { ok: false; code: 'unknownGroup'; error: string }
    | { ok: false; code: 'noSupervisor'; error: string }
    | { ok: false; code: 'notInGroup'; error: string }
    | { ok: false; code: 'onlyToSupervisor'; error: string }
    | { ok: false; code: 'notACollaborator'; error: string }
    | { ok: false; code: 'ambiguousGroup'; error: string; groups: string[] }
    | { ok: false; code: 'cycle'; error: string; path: string[] }
    | { ok: false; code: 'supervised'; error: string; supervisor: string };

/**
 * May `from` send to `to` in group `name` (seen from `from`'s quest)? `to` is a run, or `supervisor` for the group's.
 * Answers the addressee.
 */
export function checkSend(file: AgentGroupsFile, members: readonly AgentMember[], from: AgentRunRef, to: AgentRunRef | 'supervisor', name: string): { ok: true; to: AgentRunRef; group: AgentGroup; asSupervisor: boolean } | AgentRuleRefusal {
    const group = findGroup(file, from.quest, name);
    if (!group) { return { ok: false, code: 'unknownGroup', error: `There is no group "${name}" for ${runText(from)}.` }; }
    if (!group.supervisor) { return { ok: false, code: 'noSupervisor', error: `The group ${name} has no supervisor: nobody can send in it.` }; }
    if (sameRun(group.supervisor, from)) {
        if (to === 'supervisor') { return { ok: false, code: 'notACollaborator', error: `${runText(from)} supervises ${name}: name the collaborator to send to.` }; }
        if (!isCollaborator(file, members, group, to)) { return { ok: false, code: 'notACollaborator', error: `${runText(to)} is no collaborator of ${name}.` }; }
        return { ok: true, to, group, asSupervisor: true };
    }
    if (!isCollaborator(file, members, group, from)) { return { ok: false, code: 'notInGroup', error: `${runText(from)} is neither in ${name} nor its supervisor.` }; }
    if (to !== 'supervisor' && !sameRun(to, group.supervisor)) {
        return { ok: false, code: 'onlyToSupervisor', error: `A collaborator sends only to its group's supervisor (${runText(group.supervisor)}), not to ${runText(to)}.` };
    }
    return { ok: true, to: { quest: group.supervisor.quest, run: group.supervisor.run }, group, asSupervisor: false };
}

/**
 * The group a call of `caller` works in: the one it names, else its home group when it supervises nothing else; a run
 * supervising groups besides its home group must name one (refused with the list).
 */
export function groupOfCall(file: AgentGroupsFile, caller: AgentMember, named?: string): { ok: true; group: string } | AgentRuleRefusal {
    if (named?.trim()) { return { ok: true, group: named.trim() }; }
    const candidates = [...new Set([caller.group, ...groupsSupervisedBy(file, caller).map((g) => g.name)])];
    if (candidates.length === 1) { return { ok: true, group: candidates[0] }; }
    return { ok: false, code: 'ambiguousGroup', error: `${runText(caller)} works in several groups (${candidates.join(', ')}): name the group.`, groups: candidates };
}

/** Set (or clear) `group`'s parent; a parent that would make a cycle is refused with the cycle's path. */
export function setGroupParent(file: AgentGroupsFile, quest: string, name: string, parent: string | undefined): { ok: true; file: AgentGroupsFile } | AgentRuleRefusal {
    const group = findGroup(file, quest, name);
    if (!group) { return { ok: false, code: 'unknownGroup', error: `There is no group "${name}" in ${quest}.` }; }
    if (parent) {
        let p = findGroup(file, group.quest, parent);
        if (!p) { return { ok: false, code: 'unknownGroup', error: `There is no parent group "${parent}" for ${name}.` }; }
        const path = [group.name];
        while (p) {
            path.push(p.name);
            if (sameGroup(p, group)) { return { ok: false, code: 'cycle', error: `${parent} as the parent of ${name} makes a cycle: ${path.join(' → ')}.`, path }; }
            p = parentOf(file, p);
        }
    }
    const groups = file.groups.map((g) => (sameGroup(g, group) ? withParent(g, parent) : g));
    return { ok: true, file: { ...file, groups } };
}

function withParent(g: AgentGroup, parent: string | undefined): AgentGroup {
    const { parent: _old, ...rest } = g;
    return parent ? { ...rest, parent } : rest;
}

/** Enter `supervisor` for group `name` (created when missing); refused while another run supervises it. */
export function claimSupervision(file: AgentGroupsFile, quest: string, name: string, supervisor: AgentSupervisor, parent?: string): { ok: true; file: AgentGroupsFile } | AgentRuleRefusal {
    const existing = findGroup(file, quest, name);
    if (existing?.supervisor && !sameRun(existing.supervisor, supervisor)) {
        return { ok: false, code: 'supervised', error: `${name} is supervised by ${runText(existing.supervisor)}.`, supervisor: runText(existing.supervisor) };
    }
    const record: AgentGroup = { ...(existing ?? { quest, name }), supervisor };
    const groups = existing ? file.groups.map((g) => (sameGroup(g, existing) ? record : g)) : [...file.groups, record];
    const next: AgentGroupsFile = { ...file, groups };
    return parent === undefined ? { ok: true, file: next } : setGroupParent(next, record.quest, name, parent);
}

/** End `supervisor`'s role in group `name`; the group stays, without a supervisor. */
export function releaseSupervision(file: AgentGroupsFile, quest: string, name: string, supervisor: AgentRunRef): AgentGroupsFile {
    const group = findGroup(file, quest, name);
    if (!group || !sameRun(group.supervisor, supervisor)) { return file; }
    const { supervisor: _gone, ...rest } = group;
    return { ...file, groups: file.groups.map((g) => (sameGroup(g, group) ? rest : g)) };
}

// ---------------------------------------------------------------------------
// The standard groups
// ---------------------------------------------------------------------------

/** A quest's `default` group, supervised by its `quest-master` run. */
export function defaultGroupRecord(quest: string, questMaster?: AgentSupervisor): AgentGroup {
    return { quest, name: DEFAULT_AGENT_GROUP, ...(questMaster ? { supervisor: questMaster } : {}) };
}

/**
 * A release's groups: `<product>@<version>`, supervised by the release run's `release_master`, and one child group
 * `<product>@<version>/<quest>` per partner, supervised by the partner quest's run that queued the pointer.
 */
export function releaseGroupRecords(o: { release: string; quest: string; releaseMaster?: AgentSupervisor; partners: ReadonlyArray<{ quest: string; supervisor?: AgentSupervisor }> }): AgentGroup[] {
    const name = releaseGroupName(o.release);
    return [
        { quest: o.quest, name, ...(o.releaseMaster ? { supervisor: o.releaseMaster } : {}) },
        ...o.partners.map((p) => ({ quest: o.quest, name: partnerGroupName(o.release, p.quest), parent: name, ...(p.supervisor ? { supervisor: p.supervisor } : {}) })),
    ];
}

/** Write `records` into the file: a group of the same quest and name is replaced. */
export function withGroups(file: AgentGroupsFile, records: readonly AgentGroup[]): AgentGroupsFile {
    const kept = file.groups.filter((g) => !records.some((r) => sameGroup(r, g)));
    return { ...file, groups: [...kept, ...records] };
}

/** Remove a release's groups (its end or withdrawal). */
export function withoutReleaseGroups(file: AgentGroupsFile, release: string): AgentGroupsFile {
    return { ...file, groups: file.groups.filter((g) => { const k = groupKindOf(g.name); return !((k.kind === 'release' || k.kind === 'partner') && k.release === release); }) };
}

/** Where a release stands for its groups (its release todo's state, as the release lease reads it). */
export type ReleaseGroupState = 'active' | 'completed' | 'withdrawn' | 'reset' | 'gone';

/**
 * The releases of `quest` whose groups are to be taken down: every release group of the quest whose release is no
 * longer `active` (its release todo completed, withdrawn, reset or gone), with why. A partner group whose release
 * group is gone already follows its release.
 */
export function endedReleaseGroups(file: AgentGroupsFile, quest: string, stateOf: (release: string) => ReleaseGroupState): Array<{ release: string; why: Exclude<ReleaseGroupState, 'active'> }> {
    const releases = new Set<string>();
    for (const g of file.groups) {
        const k = groupKindOf(g.name);
        if ((k.kind === 'release' || k.kind === 'partner') && g.quest === quest) { releases.add(k.release); }
    }
    const out: Array<{ release: string; why: Exclude<ReleaseGroupState, 'active'> }> = [];
    for (const release of [...releases].sort()) {
        const why = stateOf(release);
        if (why !== 'active') { out.push({ release, why }); }
    }
    return out;
}

/** `groups.json` read back: unreadable records left out. */
export function parseAgentGroups(text: string): AgentGroupsFile {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return emptyAgentGroups(); }
    const list = (raw as { groups?: unknown })?.groups;
    if (!Array.isArray(list)) { return emptyAgentGroups(); }
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
    const groups: AgentGroup[] = [];
    for (const g of list as Array<Record<string, unknown>>) {
        const quest = str(g?.quest);
        const name = str(g?.name);
        if (!quest || !name) { continue; }
        const s = g.supervisor as Record<string, unknown> | undefined;
        const supervisor = s && str(s.quest) && str(s.run)
            ? { quest: str(s.quest)!, run: str(s.run)!, window: str(s.window) ?? '', session: str(s.session) ?? '', since: str(s.since) ?? '', ...(str(s.role) ? { role: str(s.role) } : {}) }
            : undefined;
        groups.push({ quest, name, ...(str(g.parent) ? { parent: str(g.parent) } : {}), ...(supervisor ? { supervisor } : {}) });
    }
    return { format: 1, groups };
}

// ---------------------------------------------------------------------------
// Supervisors lost, the agent_role aspect (07_cex3)
// ---------------------------------------------------------------------------

/** The groups whose supervisor's window is gone (no heartbeat for 90 seconds): they lose their supervisor. */
export function groupsWithGoneSupervisor(file: AgentGroupsFile, windowAlive: (windowId: string) => boolean): AgentGroup[] {
    return file.groups.filter((g) => !!g.supervisor?.window && !windowAlive(g.supervisor.window));
}

/** The system aspect that carries a run's place in its groups to its prompts. */
export const AGENT_ROLE_ASPECT = 'agent_role';
export type AgentRoleChoice = 'collaborator' | 'supervisor' | 'supervisor-with-parent';

/**
 * The `agent_role` choice of `run`: `supervisor-with-parent` while it supervises a group that has a parent,
 * `supervisor` while it supervises one, `collaborator` when its home group has a supervisor; undefined otherwise (the
 * run talks to nobody, the aspect is not sent).
 */
export function agentRoleChoice(file: AgentGroupsFile, run: AgentMember): AgentRoleChoice | undefined {
    const supervised = groupsSupervisedBy(file, run);
    if (supervised.some((g) => !!g.parent)) { return 'supervisor-with-parent'; }
    if (supervised.length) { return 'supervisor'; }
    const home = findGroup(file, run.quest, run.group);
    return home?.supervisor ? 'collaborator' : undefined;
}
