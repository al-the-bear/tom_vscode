/**
 * AGENT COLLABORATION's model (collab_execution 10_cex1, the first view of @TOM COLLAB): the agent groups of the
 * groups store (utils/agentGroups.ts) as a picker with nested groups — each quest's `default` group, a release group
 * `<product>@<version>` with its partner child groups `<product>@<version>/<quest>` — and for the selected group:
 *
 *   - the supervisor row: the release's `release_master` for a release group, the quest master for a `default`
 *     group (who it should be, when the group has none);
 *   - the collaborators' cards from the run cards: state, process item position, asking / waiting badges;
 *   - the group's open exchanges (utils/../services/agentExchanges.ts): kind, from, to, text, *urgent*, *queued*
 *     until their turn;
 *   - under a release group (and a partner group, for its release): its release phase todos' synchronisation — the
 *     Notifies a manual lane writes and whether they are there, a process item's phase hold with what it waits for —
 *     and the `release_master`'s timing (the quiet check, the last event);
 *   - the group's log (its exchanges and its group and role events), newest first;
 *   - for a release group: the release, to show it in RELEASES and the RELEASE EXPLORER.
 *
 * Pure: the stores' contents come in as values. There is no master control row and no feature master.
 */

import {
    DEFAULT_AGENT_GROUP, childGroupsOf, collaboratorsOf, groupKindOf, parentOf, runText,
    type AgentGroup, type AgentGroupsFile, type AgentMember, type AgentRunRef,
} from './agentGroups';
import type { Exchange } from '../services/agentExchanges';
import type { NotificationEvent } from './notificationEvents';
import type { ReleaseTodoView } from './releaseTodoView';

export interface AgentCollabInput {
    groups: AgentGroupsFile;
    members: readonly AgentMember[];
    /** A run's card, when known (its state, detail, position, processItem). */
    cardOf(run: AgentRunRef): Record<string, unknown> | undefined;
    exchanges: readonly Exchange[];
    /** The `agentCollab` events of the notification log. */
    events: readonly NotificationEvent[];
    /** The release todo's state (tomAi_getReleaseState's view) of a release, when it has one. */
    releaseState?(release: string): ReleaseTodoView | undefined;
    /** The release's Notify names in its notification store (what a Wait waits for). */
    notified?(release: string): string[];
    /** The release master's timing: the quiet check's last run and interval, the release's last event. */
    timing?(release: string): { quietCheck?: { lastAt?: string; everyMinutes?: number }; lastEvent?: string };
    /** The quests whose `default` group is listed even without a record (the window's, the members'). */
    quests: readonly string[];
    /** The group shown: its quest and name (default: the first). */
    selected?: { quest: string; name: string };
}

export interface PickerEntry {
    quest: string;
    name: string;
    label: string;
    depth: number;
    kind: 'default' | 'release' | 'partner' | 'other';
    selected: boolean;
    supervised: boolean;
}

export interface CollaboratorCard {
    run: string;
    state?: string;
    detail?: string;
    position?: string;
    asking: number;
    waiting: number;
}

export interface ExchangeRow {
    id: string;
    kind: string;
    from: string;
    to: string;
    text: string;
    urgent: boolean;
    queued: boolean;
    at: string;
}

export interface GroupDetail {
    quest: string;
    name: string;
    kind: PickerEntry['kind'];
    parent?: string;
    supervisor?: { run: string; role?: string; since: string; window: string };
    /** Who supervises a group of this kind (when it has no supervisor, the row says who should). */
    expectedSupervisor: string;
    collaborators: CollaboratorCard[];
    exchanges: ExchangeRow[];
    release?: {
        release: string;
        phaseTodos: Array<{ id: string; releasePhase?: string; way?: string; hold?: string; notifies: Array<{ name: string; done: boolean }> }>;
        timing?: { quietCheck?: { lastAt?: string; everyMinutes?: number }; lastEvent?: string };
        process?: string;
    };
    log: Array<{ at: string; text: string }>;
}

export interface AgentCollabViewModel {
    picker: PickerEntry[];
    group?: GroupDetail;
}

const kindOf = (name: string): PickerEntry['kind'] => groupKindOf(name).kind;
const key = (g: { quest: string; name: string }): string => `${g.quest}|${g.name}`;

/** Every group to list: the records, each quest's `default` group, a partner group's release group. */
function allGroups(input: AgentCollabInput): AgentGroup[] {
    const out = [...input.groups.groups];
    const has = (quest: string, name: string): boolean => out.some((g) => (kindOf(name) === 'default' || kindOf(name) === 'other' ? g.quest === quest : true) && g.name === name);
    for (const q of input.quests) { if (!has(q, DEFAULT_AGENT_GROUP)) { out.push({ quest: q, name: DEFAULT_AGENT_GROUP }); } }
    for (const g of [...out]) {
        const k = groupKindOf(g.name);
        if (k.kind === 'partner' && !has(g.quest, k.release)) { out.push({ quest: g.quest, name: k.release }); }
    }
    return out;
}

/** The picker: top-level groups (the defaults first, by quest), each followed by its children, nested. */
function picker(input: AgentCollabInput, groups: AgentGroup[], selected: AgentGroup | undefined): PickerEntry[] {
    const file: AgentGroupsFile = { format: 1, groups };
    const out: PickerEntry[] = [];
    const seen = new Set<string>();
    const parentKey = (g: AgentGroup): AgentGroup | undefined => {
        const p = parentOf(file, g);
        if (p) { return p; }
        const k = groupKindOf(g.name);
        return k.kind === 'partner' ? groups.find((x) => x.name === k.release) : undefined;
    };
    const visit = (g: AgentGroup, depth: number): void => {
        if (seen.has(key(g)) || depth > 6) { return; }
        seen.add(key(g));
        const kind = kindOf(g.name);
        out.push({
            quest: g.quest, name: g.name, depth, kind, supervised: !!g.supervisor,
            label: kind === 'default' ? `${g.quest} · default` : kind === 'partner' ? `${groupKindOf(g.name).kind === 'partner' ? (groupKindOf(g.name) as { partnerQuest: string }).partnerQuest : g.name} (partner)` : g.name,
            selected: !!selected && key(selected) === key(g),
        });
        const children = [...childGroupsOf(file, g), ...groups.filter((x) => !parentOf(file, x) && parentKey(x) && key(parentKey(x)!) === key(g))];
        for (const c of children.sort((a, b) => a.name.localeCompare(b.name))) { visit(c, depth + 1); }
    };
    const top = groups.filter((g) => !parentKey(g));
    const order = (g: AgentGroup): string => `${kindOf(g.name) === 'default' ? '0' : kindOf(g.name) === 'release' ? '1' : '2'}${g.quest}${g.name}`;
    for (const g of top.sort((a, b) => order(a).localeCompare(order(b)))) { visit(g, 0); }
    for (const g of groups) { visit(g, 0); }
    return out;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** The model of the view (see the module comment). */
export function buildAgentCollabView(input: AgentCollabInput): AgentCollabViewModel {
    const groups = allGroups(input);
    const file: AgentGroupsFile = { format: 1, groups };
    const selected = (input.selected && groups.find((g) => g.quest === input.selected!.quest && g.name === input.selected!.name)) || undefined;
    const list = picker(input, groups, selected);
    const first = selected ?? (list[0] ? groups.find((g) => g.quest === list[0].quest && g.name === list[0].name) : undefined);
    if (!first) { return { picker: list }; }
    for (const p of list) { p.selected = p.quest === first.quest && p.name === first.name; }
    const kind = kindOf(first.name);
    const inGroup = (x: Exchange): boolean => x.group === first.name && (kind === 'release' || kind === 'partner' || x.groupQuest === first.quest);
    const exchanges = input.exchanges.filter(inGroup);
    const open = exchanges.filter((x) => x.state === 'open');
    const collaborators = collaboratorsOf(file, input.members, first).map((r): CollaboratorCard => {
        const card = input.cardOf(r) ?? {};
        const processItem = card.processItem as { position?: string } | undefined;
        const mine = open.filter((x) => x.from.quest === r.quest && x.from.run === r.run);
        return {
            run: runText(r), ...(str(card.state) ? { state: str(card.state) } : {}), ...(str(card.detail) ? { detail: str(card.detail) } : {}),
            ...(str(processItem?.position) ?? str(card.position) ? { position: str(processItem?.position) ?? str(card.position) } : {}),
            asking: mine.filter((x) => x.kind === 'ask').length, waiting: mine.filter((x) => x.kind === 'wait').length,
        };
    });
    const k = groupKindOf(first.name);
    const releaseName = k.kind === 'release' || k.kind === 'partner' ? k.release : undefined;
    let release: GroupDetail['release'];
    if (releaseName) {
        const state = input.releaseState?.(releaseName);
        const notified = new Set(input.notified?.(releaseName) ?? []);
        release = {
            release: releaseName,
            phaseTodos: (state?.phaseTodos ?? []).map((p) => {
                const holdText = p.hold && p.hold.verdict !== 'release' ? (p.hold.verdict === 'wait' ? `waits for ${p.hold.missing.join(', ')}` : `inconsistent: ${p.hold.reason}`) : undefined;
                // The manual way's lane Notifies (utils/releaseTodoPlan.ts buildReleaseTodoLane): one per member, then the
                // release phase todo's own; the next phase's Waits wait for them.
                const manual = p.way?.way === 'manual';
                const notifies = manual ? [...p.members.map((m) => `${m.id}-${p.id}`), `done-${p.id}`].map((name) => ({ name, done: notified.has(name) })) : [];
                return { id: p.id, ...(p.releasePhase ? { releasePhase: p.releasePhase } : {}), ...(p.way ? { way: p.way.way === 'process' ? `process ${p.way.process}` : 'manual' } : {}), ...(holdText ? { hold: holdText } : {}), notifies };
            }),
            ...(input.timing ? { timing: input.timing(releaseName) } : {}),
            ...(state?.process ? { process: state.process.position } : {}),
        };
    }
    const groupEvents = input.events.filter((e) => e.type === 'agentCollab' && [e.user?.title, ...(e.user?.details ?? [])].some((t) => typeof t === 'string' && t.includes(first.name)));
    const log = [
        ...exchanges.map((x) => ({ at: x.closed?.at ?? x.answer?.at ?? x.createdAt, text: `${x.kind} ${runText(x.from)} → ${runText(x.to)}: ${x.text.split('\n')[0]}${x.state !== 'open' ? ` (${x.state})` : ''}` })),
        ...groupEvents.map((e) => ({ at: e.at, text: e.user?.title ?? e.type })),
    ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
    const parent = parentOf(file, first);
    const sup = first.supervisor;
    return {
        picker: list,
        group: {
            quest: first.quest, name: first.name, kind, ...(parent ? { parent: parent.name } : {}),
            ...(sup ? { supervisor: { run: runText(sup), ...(sup.role ? { role: sup.role } : {}), since: sup.since, window: sup.window } } : {}),
            expectedSupervisor: kind === 'release' ? 'the release\'s release_master' : kind === 'default' ? `the quest master of ${first.quest}` : kind === 'partner' ? `the quest master of ${(k as { partnerQuest: string }).partnerQuest}` : 'a run that claims it',
            collaborators,
            exchanges: open.map((x) => ({
                id: x.id, kind: x.kind, from: runText(x.from), to: runText(x.to), text: x.text, urgent: x.urgent, queued: x.delivered?.how === 'queued', at: x.createdAt,
            })),
            ...(release ? { release } : {}),
            log,
        },
    };
}
