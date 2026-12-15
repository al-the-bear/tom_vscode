/**
 * USER NOTIFICATIONS for the Needs-attention store (needattn1; services/attentionStore.ts): a new item — posted by
 * tomAi_needsAttention or written by a script with no VS Code involved — becomes one `attention` event in the shared
 * notification log. Every window of this machine follows the store's `items/` folder; the first to claim an item
 * (`notified/<id>`, created exclusively) writes its event, so the log holds it once whatever the number of windows.
 * Its row opens the Q&A editor's Needs attention tab.
 */

import * as fs from 'fs';

import { attentionItemsDir, claimAttentionNotice, listAttentionItems, type AttentionItem } from './attentionStore';
import type { NotificationDraft } from './notificationLog';

/** The `attention` event of a new item. */
export function attentionNotificationDraft(item: AttentionItem): NotificationDraft {
    const s = item.source;
    const from = [s.script ?? 'a script', s.quest ? `quest ${s.quest}${s.run ? ` (run ${s.run})` : ''}` : undefined, `on ${s.host}`].filter(Boolean).join(', ');
    return {
        type: 'attention',
        ...(s.run ? { run: s.run } : {}),
        user: {
            kind: item.mode === 'wait' ? 'attention-wait' : 'attention',
            key: item.id,
            title: `Needs attention: ${item.title}`,
            details: [
                `From ${from}`,
                ...(item.mode === 'wait' ? ['Waits for your answer'] : []),
                ...(item.actions.length ? [`Actions: ${item.actions.map((a) => a.label).join(', ')}`] : []),
                ...item.text.split('\n').filter((l) => l.trim()).slice(0, 6),
            ],
        },
    };
}

/** Tell USER NOTIFICATIONS about every open item no window has told it about yet; answers how many were told. */
export function noticeNewAttentionItems(emit: (drafts: NotificationDraft[]) => void): number {
    const drafts = listAttentionItems().filter((e) => claimAttentionNotice(e.item.id)).map((e) => attentionNotificationDraft(e.item));
    if (drafts.length) { emit(drafts); }
    return drafts.length;
}

/**
 * Follow the store's `items/` folder (created when missing): each change tells USER NOTIFICATIONS about the new items
 * and calls `changed`. Answers what stops it.
 */
export function watchAttentionStore(emit: (drafts: NotificationDraft[]) => void, changed: () => void = () => undefined): { dispose(): void } {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = (): void => {
        try { noticeNewAttentionItems(emit); } catch { /* the store is a convenience */ }
        try { changed(); } catch { /* the page refreshes on its own too */ }
    };
    let watcher: fs.FSWatcher | undefined;
    try {
        fs.mkdirSync(attentionItemsDir(), { recursive: true });
        watcher = fs.watch(attentionItemsDir(), () => {
            if (timer) { clearTimeout(timer); }
            timer = setTimeout(() => { timer = undefined; check(); }, 200);
        });
        watcher.on('error', () => { try { watcher?.close(); } catch { /* gone */ } });
        watcher.unref();
    } catch { /* no home folder to write: nothing to follow */ }
    check();
    return {
        dispose: () => {
            if (timer) { clearTimeout(timer); timer = undefined; }
            try { watcher?.close(); } catch { /* gone */ }
        },
    };
}
