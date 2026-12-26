/* eslint-disable @typescript-eslint/naming-convention -- the queue entry files' YAML keys */
/**
 * The queue marks of a quest that this window's queue does not serve (the idea remote_control, part-todos): the
 * quest's queue entry files (`<host>_<workspace>_<time>[-<token>]_<quest>.<type>.entry.queue.yaml`, in the shared
 * queue folder every window writes, utils/queueStep5Utils.ts names them) read into the shape the marks take
 * (utils/todoQueueMarks.ts `QueueItemForMarks`), in their queue order. A file of another quest is ignored; a file that
 * does not read is skipped.
 *
 * Pure: the files come in as `{fileName, text}`; no `fs`, no `vscode`.
 */

import * as YAML from 'yaml';

import { sanitizeFilePart } from './queueStep5Utils';
import type { QueueItemForMarks } from './todoQueueMarks';

/** The suffix of a queue entry file. */
export const QUEUE_ENTRY_SUFFIX = '.entry.queue.yaml';

/** One queue entry file. */
export interface QueueEntryText {
    fileName: string;
    text: string;
}

/** Whether `fileName` is a queue entry file of quest `quest` (its name's quest part, before the type). */
export function isQuestQueueEntryFile(fileName: string, quest: string): boolean {
    if (!fileName.endsWith(QUEUE_ENTRY_SUFFIX)) { return false; }
    const stem = fileName.slice(0, -QUEUE_ENTRY_SUFFIX.length);
    const dot = stem.lastIndexOf('.');
    const head = dot >= 0 ? stem.slice(0, dot) : stem;
    return head.endsWith(`_${sanitizeFilePart(quest || 'default')}`);
}

interface EntryDoc {
    meta?: { id?: unknown; quest?: unknown; status?: unknown; created?: unknown; 'main-prompt'?: unknown; 'queue-order-index'?: unknown };
    'prompt-queue'?: Array<Record<string, unknown>>;
}

/** The queue items of quest `quest` from its entry files, in queue order (the order index, then the time created). */
export function questQueueEntryMarks(files: readonly QueueEntryText[], quest: string): QueueItemForMarks[] {
    const out: Array<QueueItemForMarks & { order: number }> = [];
    for (const f of files) {
        if (!isQuestQueueEntryFile(f.fileName, quest)) { continue; }
        let doc: EntryDoc;
        try { doc = YAML.parse(f.text) as EntryDoc; } catch { continue; }
        const meta = doc?.meta;
        if (!meta || typeof meta.id !== 'string' || (typeof meta.quest === 'string' && meta.quest !== quest)) { continue; }
        const prompts = Array.isArray(doc['prompt-queue']) ? doc['prompt-queue'] : [];
        const mainId = typeof meta['main-prompt'] === 'string' ? meta['main-prompt'] : undefined;
        const main = prompts.find((p) => p && p.id === mainId) ?? prompts.find((p) => p && p.type === 'main') ?? {};
        const processRun = main['process-run'] as { run?: unknown } | undefined;
        const run = typeof main.run === 'string' && main.run ? main.run : typeof processRun?.run === 'string' ? processRun.run : undefined;
        const repeat = main['repeat-count'];
        out.push({
            id: meta.id,
            status: typeof meta.status === 'string' ? meta.status : 'pending',
            ...(typeof meta.created === 'string' ? { createdAt: meta.created } : {}),
            ...(typeof repeat === 'number' || typeof repeat === 'string' ? { repeatCount: repeat } : {}),
            ...(typeof main['todo-id-pattern'] === 'string' ? { todoIdPattern: main['todo-id-pattern'] } : {}),
            ...(run ? { run } : {}),
            order: typeof meta['queue-order-index'] === 'number' ? meta['queue-order-index'] : Number.MAX_SAFE_INTEGER,
        });
    }
    out.sort((a, b) => a.order - b.order || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
    return out.map(({ order: _order, ...item }) => item);
}
