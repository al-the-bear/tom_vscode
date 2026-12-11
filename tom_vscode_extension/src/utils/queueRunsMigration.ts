/**
 * The `_ai` format migration's step of format version 15: each quest's queue
 * settings keep only the quest's own runs.
 *
 * The queue settings file (`_ai/queue/queue-settings.yaml`, machine-local)
 * once held one `runs:` list for every quest. When the settings became per
 * quest (`runs-by-quest.<quest>`), a quest without an entry of its own started
 * from that shared list, so every quest got every run any quest had. Since
 * format version 14 a run with queue settings is a run of its quest (the lanes
 * of ProcessStateStore), so those copies showed in every window: PROCESS, RUNS,
 * the run pickers.
 *
 * The step keeps, per quest, the runs the quest uses ({@link questOwnRuns}):
 * the standard runs, the lanes of its todos' processes, the runs of its
 * sessions (`<session>@<run>`, any host), of its run state files (live or
 * `config/migrated/`) and of its queue items on this machine. Every other run
 * leaves the quest's entry. The old shared `runs:` is split the same way into
 * the quests that use each run, then removed, so no quest starts from it again.
 * The file's top-level keys (the start values) stay.
 *
 * Idempotent: a second run changes nothing. vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse, stringify } from 'yaml';

import { STANDARD_RUNS, normalizeRun } from './processRuns';
import { RUNS_BY_QUEST_KEY } from './runQueueSettings';

/** The queue settings file, under `_ai/queue/`. */
export const QUEUE_SETTINGS_REL = path.join('queue', 'queue-settings.yaml');

type Doc = Record<string, unknown>;

const isMap = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);

function list(dir: string): string[] {
    try { return fs.readdirSync(dir); } catch { return []; }
}

function readYaml(file: string): unknown {
    try { return parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; }
}

/** The run a session name belongs to: `<session>@<run>`, else `default`. */
function sessionRun(name: string): string {
    const base = name.replace(/\.session\.json$/, '');
    const at = base.lastIndexOf('@');
    return normalizeRun(at >= 0 ? base.slice(at + 1) : undefined);
}

/** The runs quest `quest` uses: standard runs, process lanes, sessions, run state files, queue items here. */
export function questOwnRuns(aiRoot: string, quest: string): Set<string> {
    const own = new Set<string>(STANDARD_RUNS);
    const questDir = path.join(aiRoot, 'quests', quest);
    // The lanes of its todos' processes (format version 14), every live todo file.
    for (const name of list(questDir)) {
        if (!name.endsWith('.todo.yaml') || /^[^.]*-(archived|deleted)\./.test(name)) { continue; }
        const doc = readYaml(path.join(questDir, name));
        const todos = isMap(doc) && Array.isArray(doc.todos) ? doc.todos : [];
        for (const t of todos) {
            const processes = isMap(t) && Array.isArray(t.processes) ? t.processes : [];
            for (const p of processes) { if (isMap(p) && typeof p.run === 'string' && p.run.trim()) { own.add(normalizeRun(p.run)); } }
        }
    }
    // Its sessions, every host's (`history/<host>/sessions/`, and the older `history/` itself).
    const history = path.join(questDir, 'history');
    for (const host of list(history)) {
        for (const name of list(path.join(history, host, 'sessions'))) { own.add(sessionRun(name)); }
    }
    for (const name of list(history)) { if (name.endsWith('.session.json')) { own.add(sessionRun(name)); } }
    // Its run state files, migrated or not.
    for (const dir of [path.join(questDir, 'config'), path.join(questDir, 'config', 'migrated')]) {
        for (const name of list(dir)) {
            const m = new RegExp(`^process-state\\.${quest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(.+)\\.yaml$`).exec(name);
            if (m) { own.add(normalizeRun(m[1])); }
        }
    }
    // Its queue items on this machine.
    const queue = path.join(aiRoot, 'queue');
    for (const name of list(queue)) {
        if (!name.endsWith('.entry.queue.yaml') || !name.includes(`_${quest}.`)) { continue; }
        const doc = readYaml(path.join(queue, name));
        if (!isMap(doc) || (isMap(doc.meta) && doc.meta.quest !== undefined && doc.meta.quest !== quest)) { continue; }
        const prompts = Array.isArray(doc['prompt-queue']) ? doc['prompt-queue'] : [];
        for (const p of prompts) { own.add(normalizeRun(isMap(p) && typeof p.run === 'string' ? p.run : undefined)); }
    }
    return own;
}

export interface QueueRunsMigrationContext {
    aiRoot: string;
    /** Every quest folder of the workspace (the old shared runs are split among them). */
    quests: readonly string[];
    apply: boolean;
    change(quest: string, detail: string): void;
    problem(quest: string, detail: string): void;
}

/** Keep each quest's own runs in the queue settings, split the old shared `runs:`; answers the quests changed. */
export function migrateQueueRunsByQuest(ctx: QueueRunsMigrationContext): string[] {
    const file = path.join(ctx.aiRoot, QUEUE_SETTINGS_REL);
    if (!fs.existsSync(file)) { return []; }
    const doc = readYaml(file);
    if (!isMap(doc)) { ctx.problem('(machine)', `${QUEUE_SETTINGS_REL} does not parse; left as it is`); return []; }
    const byQuest: Record<string, Doc> = isMap(doc[RUNS_BY_QUEST_KEY]) ? { ...(doc[RUNS_BY_QUEST_KEY] as Record<string, Doc>) } : {};
    const shared = isMap(doc.runs) ? doc.runs : undefined;
    const changed: string[] = [];
    const ownOf = new Map<string, Set<string>>();
    const own = (quest: string): Set<string> => {
        let s = ownOf.get(quest);
        if (!s) { s = questOwnRuns(ctx.aiRoot, quest); ownOf.set(quest, s); }
        return s;
    };
    for (const [quest, entry] of Object.entries(byQuest)) {
        if (!isMap(entry)) { continue; }
        const keep: Doc = {};
        const dropped: string[] = [];
        for (const [run, settings] of Object.entries(entry)) {
            if (own(quest).has(normalizeRun(run))) { keep[run] = settings; } else { dropped.push(run); }
        }
        if (!dropped.length) { continue; }
        byQuest[quest] = keep;
        changed.push(quest);
        ctx.change(quest, `queue settings: runs of other quests removed: ${dropped.join(', ')}`);
    }
    if (shared) {
        // The old shared list: each run to the quests that use it (a quest with an entry keeps its own settings).
        for (const quest of ctx.quests) {
            if (isMap(byQuest[quest])) { continue; }
            const mine = Object.entries(shared).filter(([run]) => own(quest).has(normalizeRun(run)));
            if (!mine.length) { continue; }
            byQuest[quest] = Object.fromEntries(mine);
            if (!changed.includes(quest)) { changed.push(quest); }
            ctx.change(quest, `queue settings: its runs taken from the old shared list: ${mine.map(([run]) => run).join(', ')}`);
        }
        ctx.change('(machine)', `queue settings: the old shared runs list removed (${Object.keys(shared).join(', ') || 'empty'})`);
    }
    if ((changed.length || shared) && ctx.apply) {
        const next: Doc = { ...doc, [RUNS_BY_QUEST_KEY]: byQuest };
        delete next.runs;
        fs.writeFileSync(file, stringify(next, { lineWidth: 120 }), 'utf8');
    }
    return changed;
}
