/**
 * The one set of actions every entry of the Q&A editor can carry (qaactions1): an answer (tomAi_answerUser), an open
 * question (tomAi_askUser), a todo waiting for decisions, a suggested todo (tomAi_suggestTodo) and a Needs-attention
 * item (tomAi_needsAttention, the store's scripts). An agent attaches them with the tools' `actions`; the editor adds
 * its own ({@link builtInEntryActions}). What a click does is handlers/entryActionRunner.ts.
 *
 * | Kind | Does | Fields |
 * | --- | --- | --- |
 * | `suggestTodo` | files the todo record with the Add todo pickers (its id, where it goes) | `record`, `quest?`, `file?` |
 * | `fileIntoGroup` | files the todo record into a group todo (`group`, else the group picked) | `record`, `quest?`, `group?` |
 * | `queueTodo` | queues a todo (a group todo as a GROUP item): quest → run → session, at `position` | `todo` `<quest>/<id>`, `run?`, `position?` |
 * | `sendPrompt` | queues a prompt: quest → run → session → place, the entry's run preselected | `prompt`, `quest?`, `run?`, `position?` |
 * | `sendToQuestMaster` | asks the user's instruction in a text area (optional), then queues the prompt into a quest's `quest-master` run (preselected; another target can be picked) | `prompt`, `quest?`, `position?` |
 * | `answer` | an answering choice: recorded (Needs attention), the ask answered with its label (a question) | — |
 * | `run` | runs a command in a terminal of the window | `command`, `cwd?`, `shell?` |
 * | `copy` | copies a command to the clipboard | `command` |
 *
 * Every Add todo (`suggestTodo`, `fileIntoGroup`, the Suggested todos tab, an answer's suggested todos, Needs attention's
 * Create todo) can also queue the todo it filed (Add and queue, rmcfollow8): a queued walk that reaches it takes it,
 * else it is queued as a TODO item where the user picks (handlers/entryActionRunner.ts `queueAddedTodo`).
 *
 * vscode-free.
 */

/** The kinds of action, in the order the tools document them. */
export const ENTRY_ACTION_KINDS = ['suggestTodo', 'fileIntoGroup', 'queueTodo', 'sendPrompt', 'sendToQuestMaster', 'answer', 'run', 'copy'] as const;
export type EntryActionKind = typeof ENTRY_ACTION_KINDS[number];

/** Where in a run's queue an item goes: its end (the default), its top, or next to send. */
export const QUEUE_PLACES = ['end', 'top', 'next'] as const;
export type QueuePlace = typeof QUEUE_PLACES[number];

/** The run a quest's quest master works in. */
export const QUEST_MASTER_RUN = 'quest-master';

/** The most actions one entry carries. */
export const MAX_ENTRY_ACTIONS = 8;

/** A button of an entry. */
export interface EntryAction {
    /** Letters, digits, `.`, `_`, `-` (at most 128); unique in its entry; never `dismiss`. */
    id: string;
    label: string;
    kind: EntryActionKind;
    /** `run` / `copy`: the command line. */
    command?: string;
    /** `run`: the folder it runs in. */
    cwd?: string;
    /** `run`: the shell the terminal starts (default the user's). */
    shell?: string;
    /** `queueTodo`: `<quest>/<todo id>`. */
    todo?: string;
    /** `sendPrompt` / `sendToQuestMaster`: the prompt. */
    prompt?: string;
    /** The quest it goes to (default the entry's, else the window's). */
    quest?: string;
    /** `queueTodo` / `sendPrompt`: the run preselected (default the entry's). */
    run?: string;
    /** `queueTodo` / `sendPrompt` / `sendToQuestMaster`: the queue place preselected (default `end`; a todo: the queue-place switch). */
    position?: QueuePlace;
    /** `suggestTodo` / `fileIntoGroup`: the complete todo record, as tomAi_createQuestTodo takes it. */
    record?: Record<string, unknown>;
    /** `suggestTodo`: the todo file it names in its quest. */
    file?: string;
    /** `fileIntoGroup`: the group todo it joins; unset: picked. */
    group?: string;
}

const ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;
const TODO_REF = /^[^/\s]+\/[^/\s]+$/;
const STRING_KEYS = ['command', 'cwd', 'shell', 'todo', 'prompt', 'quest', 'run', 'file', 'group'] as const;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** Why `raw` is no valid action, or the action. */
export function parseEntryAction(raw: unknown): { action: EntryAction } | { error: string } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return { error: 'an action is an object {id, label, kind, ...}' }; }
    const r = raw as Record<string, unknown>;
    const id = str(r.id);
    const label = str(r.label);
    const kind = r.kind as EntryActionKind;
    if (!id || !ID.test(id) || id === 'dismiss') { return { error: `action id ${JSON.stringify(r.id)}: letters, digits, '.', '_', '-' (not 'dismiss')` }; }
    if (!label) { return { error: `action ${id}: \`label\` is required` }; }
    if (!ENTRY_ACTION_KINDS.includes(kind)) { return { error: `action ${id}: \`kind\` is one of ${ENTRY_ACTION_KINDS.join(', ')}` }; }
    if ((kind === 'run' || kind === 'copy') && !str(r.command)) { return { error: `action ${id}: a ${kind} action needs \`command\`` }; }
    if (kind === 'queueTodo' && !TODO_REF.test(String(r.todo ?? ''))) { return { error: `action ${id}: a queueTodo action needs \`todo\` as <quest>/<todo id>` }; }
    if ((kind === 'sendPrompt' || kind === 'sendToQuestMaster') && !str(r.prompt)) { return { error: `action ${id}: a ${kind} action needs \`prompt\`` }; }
    const record = r.record;
    if (kind === 'suggestTodo' || kind === 'fileIntoGroup') {
        if (!record || typeof record !== 'object' || Array.isArray(record) || !str((record as Record<string, unknown>).id)) {
            return { error: `action ${id}: a ${kind} action needs \`record\`: the complete todo record with its id` };
        }
    }
    if (r.position !== undefined && !(QUEUE_PLACES as readonly unknown[]).includes(r.position)) {
        return { error: `action ${id}: \`position\` is one of ${QUEUE_PLACES.join(', ')}` };
    }
    const action: EntryAction = { id, label, kind };
    for (const key of STRING_KEYS) {
        const v = str(r[key]);
        if (v !== undefined) { action[key] = v; }
    }
    if (r.position !== undefined) { action.position = r.position as QueuePlace; }
    if ((kind === 'suggestTodo' || kind === 'fileIntoGroup') && record) { action.record = { ...(record as Record<string, unknown>) }; }
    return { action };
}

/**
 * Why the list `raw` (undefined: none) is no valid list of actions, or the actions. `answerable: false`: the entry
 * has nothing an `answer` action could answer (an answer given, a suggested todo), which is refused.
 */
export function parseEntryActions(raw: unknown, opts: { answerable?: boolean } = {}): { actions: EntryAction[] } | { error: string } {
    if (raw === undefined || raw === null) { return { actions: [] }; }
    if (!Array.isArray(raw)) { return { error: '`actions` is a list of {id, label, kind, ...}' }; }
    if (raw.length > MAX_ENTRY_ACTIONS) { return { error: `at most ${MAX_ENTRY_ACTIONS} actions` }; }
    const actions: EntryAction[] = [];
    for (const a of raw) {
        const parsed = parseEntryAction(a);
        if ('error' in parsed) { return parsed; }
        if (actions.some((x) => x.id === parsed.action.id)) { return { error: `action id ${parsed.action.id} twice` }; }
        if (parsed.action.kind === 'answer' && opts.answerable === false) {
            return { error: `action ${parsed.action.id}: an \`answer\` action answers a question, a Needs-attention item or a decision; this entry has nothing to answer` };
        }
        actions.push(parsed.action);
    }
    return { actions };
}

/**
 * The todo records of `actions` checked as tomAi_createQuestTodo checks one (`problem` says why one would be refused
 * in its quest, `defaultQuest` when the action names none): the problems, each naming its action.
 */
export function entryActionRecordProblems(
    actions: readonly EntryAction[],
    defaultQuest: string,
    problem: (quest: string, record: Record<string, unknown>, file?: string) => string | undefined,
): string[] {
    const out: string[] = [];
    for (const a of actions) {
        if (!a.record) { continue; }
        const quest = a.quest ?? defaultQuest;
        if (!quest || quest === 'default') { out.push(`action ${a.id}: no quest: name it in \`quest\``); continue; }
        const p = problem(quest, a.record, a.file);
        if (p) { out.push(`action ${a.id} (${String(a.record.id)}): ${p}`); }
    }
    return out;
}

/** What an action does, for its button's tooltip. */
export function entryActionDetail(a: EntryAction): string | undefined {
    const at = a.position && a.position !== 'end' ? ` (${a.position === 'top' ? 'at the top of the queue' : 'next to send'})` : '';
    switch (a.kind) {
        case 'run': return `Runs in a terminal of this window${a.cwd ? ` in ${a.cwd}` : ''}: ${a.command}`;
        case 'copy': return `Copies to the clipboard: ${a.command}`;
        case 'queueTodo': return `Queues the todo ${a.todo}${at}: asks the quest, run and session`;
        case 'sendPrompt': return `Queues the prompt${a.quest ? ` into ${a.quest}${a.run ? ` / ${a.run}` : ''}` : ''}${at}: asks where. ${a.prompt}`;
        case 'sendToQuestMaster': return `Sends the prompt to the quest master${a.quest ? ` of ${a.quest}` : ''}${at}: asks your instruction for it (optional), then where (Enter sends there). ${a.prompt}`;
        case 'suggestTodo': return a.id === CREATE_TODO_ACTION_ID
            ? 'Creates a todo from this item: its title and description prefilled for editing, then its id and where it goes; closes the item unless you keep it open'
            : `Adds the todo ${String(a.record?.id ?? '')}${a.quest ? ` to ${a.quest}` : ''}: asks its id and where it goes`;
        case 'fileIntoGroup': return `Files the todo ${String(a.record?.id ?? '')} into ${a.group ? `the group todo ${a.group}` : 'a group todo you pick'}`;
        case 'answer': return 'Answers with this choice';
        default: return undefined;
    }
}

/** An action as the editor's buttons show it. */
/** An action as a page shows it; a `copy` action carries its text (`copy`), which a remote page copies within the tap. */
export interface EntryActionView { id: string; label: string; kind: EntryActionKind; detail?: string; copy?: string }

export function entryActionView(a: EntryAction): EntryActionView {
    const detail = entryActionDetail(a);
    return { id: a.id, label: a.label, kind: a.kind, ...(detail ? { detail } : {}), ...(a.kind === 'copy' && a.command ? { copy: a.command } : {}) };
}

/** The entry an action is clicked on: its quest and run (the pickers' defaults), who filed it (a todo added from it). */
export interface EntryActionContext {
    quest?: string;
    run?: string;
    filedBy?: Record<string, string>;
}

/** An entry's actions — the agent's first, then the editor's own — and its context. */
export interface EntryActionSet {
    actions: EntryAction[];
    ctx: EntryActionContext;
}

/** The ids of the editor's own actions (never an agent's: they start with `builtin-`). */
export const BUILT_IN_ACTION_PREFIX = 'builtin-';

/** What the editor knows of an entry, for its own actions. */
export interface BuiltInEntryContext {
    /** The entry's kind. */
    entry: 'answer' | 'question' | 'decision' | 'suggested' | 'attention';
    /** Its quest ('' or undefined: none). */
    quest?: string;
    /** The todo it is about (a decision's todo, an answer's or question's todo). */
    todo?: string;
    /** Its title. */
    title: string;
    /** Its text, quoted in the prompt to the quest master. */
    text?: string;
    /** A suggested todo: its record. */
    record?: Record<string, unknown>;
}

/**
 * The prompt a Send to quest master sends with the user's `comment` (rmcfollow8): the instruction above the prompt and
 * the entry it quotes; an empty comment leaves the prompt as it is.
 */
export function withUserInstruction(prompt: string, comment: string | undefined): string {
    const instruction = (comment ?? '').trim();
    if (!instruction) { return prompt; }
    return ['**The user\'s instruction:**', '', instruction, '', '---', '', prompt].join('\n');
}

/** The id of Needs attention's Create todo (the editor's own action; handlers/qaAttention.ts runs it). */
export const CREATE_TODO_ACTION_ID = `${BUILT_IN_ACTION_PREFIX}createTodo`;

/** What Create todo prefills from a Needs-attention item. */
export interface AttentionTodoSource {
    id: string;
    title: string;
    text: string;
    created: string;
    source: { host?: string; quest?: string; run?: string; script?: string };
}

/**
 * The todo Create todo prefills from a Needs-attention item (rmcfollow8): its title; its text, then where it came from
 * (host, quest, run, script) and the item; not started, priority medium. `id` is the suggested id (asked again).
 */
export function attentionTodoRecord(item: AttentionTodoSource, id: string): Record<string, unknown> {
    const s = item.source;
    const from = [s.host ? `host ${s.host}` : '', s.quest ? `quest ${s.quest}` : '', s.run ? `run ${s.run}` : '', s.script ? `script ${s.script}` : ''].filter(Boolean).join(', ');
    const body = item.text.trim();
    return {
        id,
        title: item.title,
        description: [...(body ? [body, ''] : []), `From the Needs-attention item ${item.id} (${item.created}${from ? `; ${from}` : ''}).`].join('\n'),
        status: 'not-started',
        priority: 'medium',
    };
}

/** The prompt the editor's own Send to quest master sends: the entry quoted, the user asks the quest master to take it up. */
export function questMasterPrompt(c: BuiltInEntryContext): string {
    const what = { answer: 'an answer', question: 'a question', decision: 'a todo waiting for decisions', suggested: 'a suggested todo', attention: 'a Needs-attention item' }[c.entry];
    const body = (c.text ?? '').trim();
    return [
        `The user forwards ${what} from the Q&A editor to you, the quest master${c.quest ? ` of ${c.quest}` : ''}: take it up.`,
        '',
        `**${c.title}**${c.todo ? ` (todo ${c.todo})` : ''}`,
        ...(body ? ['', body.split('\n').map((l) => `> ${l}`).join('\n')] : []),
    ].join('\n');
}

/**
 * The actions the editor offers on an entry beside an agent's: Send to quest master on every entry of a quest; Queue
 * todo on a todo waiting for decisions; File into group on a suggested todo; Create todo on a Needs-attention item.
 */
export function builtInEntryActions(c: BuiltInEntryContext): EntryAction[] {
    const out: EntryAction[] = [];
    if (c.entry === 'attention') {
        // Its record is made when it is clicked (the id's date code, the item's source): handlers/qaAttention.ts.
        out.push({ id: CREATE_TODO_ACTION_ID, label: 'Create todo…', kind: 'suggestTodo', record: { id: 'todo', title: c.title }, ...(c.quest ? { quest: c.quest } : {}) });
    }
    if (c.entry === 'suggested' && c.record) {
        out.push({ id: `${BUILT_IN_ACTION_PREFIX}fileIntoGroup`, label: 'File into group…', kind: 'fileIntoGroup', record: c.record, ...(c.quest ? { quest: c.quest } : {}) });
    }
    if (c.entry === 'decision' && c.quest && c.todo) {
        out.push({ id: `${BUILT_IN_ACTION_PREFIX}queueTodo`, label: 'Queue todo…', kind: 'queueTodo', todo: `${c.quest}/${c.todo}` });
    }
    if (c.quest && c.quest !== 'default') {
        out.push({ id: `${BUILT_IN_ACTION_PREFIX}questMaster`, label: 'Send to quest master…', kind: 'sendToQuestMaster', quest: c.quest, prompt: questMasterPrompt(c) });
    }
    return out;
}

/** The JSON schema of an `actions` argument (tomAi_answerUser, tomAi_askUser, tomAi_needsAttention, tomAi_suggestTodo). */
export const ENTRY_ACTIONS_SCHEMA = {
    type: 'array',
    maxItems: MAX_ENTRY_ACTIONS,
    description: 'Buttons on the entry in the Q&A editor (qaactions1), each `{id, label, kind, ...}`: `suggestTodo` (`record` — the complete '
        + 'todo record —, `quest?`, `file?`: Add todo), `fileIntoGroup` (`record`, `quest?`, `group?`: into a group todo), `queueTodo` '
        + '(`todo` `<quest>/<id>`, `run?`, `position?`), `sendPrompt` (`prompt`, `quest?`, `run?`, `position?`), `sendToQuestMaster` '
        + '(`prompt`, `quest?`, `position?`: the quest\'s quest-master run), `answer` (an answering choice), `run` (`command`, `cwd?`, '
        + '`shell?`), `copy` (`command`). `position`: end (default), top, next. Every queuing action asks its target where the user clicks, '
        + 'yours preselected.',
    items: {
        type: 'object',
        required: ['id', 'label', 'kind'],
        properties: {
            id: { type: 'string', description: 'Letters, digits, `.`, `_`, `-`; unique in the entry.' },
            label: { type: 'string' },
            kind: { type: 'string', enum: [...ENTRY_ACTION_KINDS] },
            record: { type: 'object', description: 'suggestTodo / fileIntoGroup: the complete todo record, as tomAi_createQuestTodo takes it.' },
            quest: { type: 'string' },
            file: { type: 'string' },
            group: { type: 'string', description: 'fileIntoGroup: the group todo it joins; unset: the user picks one.' },
            todo: { type: 'string', description: 'queueTodo: `<quest>/<todo id>`.' },
            prompt: { type: 'string' },
            run: { type: 'string' },
            position: { type: 'string', enum: [...QUEUE_PLACES] },
            command: { type: 'string' },
            cwd: { type: 'string' },
            shell: { type: 'string' },
        },
    },
} as const;
