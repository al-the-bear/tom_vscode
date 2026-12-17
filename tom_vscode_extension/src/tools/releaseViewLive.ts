/* eslint-disable @typescript-eslint/no-require-imports -- the window's modules are loaded on use */
/**
 * The live inputs of the release view (utils/releaseView.ts `buildReleaseView`, release_cycles 10_rcy2): the Tom
 * root's files, the window's workspace quests, the todo files, repos.yaml, the tom_specs definition, the window-state
 * files, the queue entries and the notification log. Its change event is services/releaseViewWatcher.ts.
 */

import * as fs from 'fs';

import type { ReleaseQueueItem, ReleaseViewSources } from '../utils/releaseView';

/** The live inputs of buildReleaseView: the files of the Tom root, the window states, the queue, the notification log. */
export function liveReleaseViewSources(): ReleaseViewSources | undefined {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the module's export
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const root = WsPaths.tomRoot;
    const questsRoot = WsPaths.ai('quests');
    if (!root || !questsRoot) { return undefined; }
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the module's export
    const { SomModelService } = require('../services/som-model-service') as typeof import('../services/som-model-service');
    return {
        root,
        questsRoot,
        spec: SomModelService.instance,
        quests: () => {
            const listed = (require('../services/aiWorkspaceLive') as typeof import('../services/aiWorkspaceLive')).windowWorkspaceQuests()?.quests;
            if (listed?.length) { return listed; }
            try { return fs.readdirSync(questsRoot, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name); } catch { return []; }
        },
        todoSource: (require('../services/todoResolverLive') as typeof import('../services/todoResolverLive')).liveTodoSource(questsRoot),
        repositoryOf: (abs) => (require('./releaseWideLive') as typeof import('./releaseWideLive')).liveRepositoryOf(abs),
        processPhases: (id) => {
            try {
                const { ProcessStateStore } = require('../managers/processStateStore') as typeof import('../managers/processStateStore'); // eslint-disable-line @typescript-eslint/naming-convention
                const def = ProcessStateStore.instance?.list().find((e) => e.id === id)?.definition;
                return def ? def.phases.map((p) => ({ id: p.id, steps: p.steps.map((s) => s.id) })) : undefined;
            } catch { return undefined; }
        },
        windows: () => (require('../services/windowState') as typeof import('../services/windowState')).loadAllWindowStates() as unknown as import('../utils/questWindowStatus').WindowStateInput[],
        queueItems: () => liveQueueItems(),
        notifications: () => {
            const log = require('../services/notificationLog') as typeof import('../services/notificationLog');
            const file = log.notificationLogFile();
            return file ? log.readNotificationEvents(file) : [];
        },
    };
}

/** The queue entries as the view reads them. */
function liveQueueItems(): ReleaseQueueItem[] {
    const storage = require('../storage/queueFileStorage') as typeof import('../storage/queueFileStorage');
    return storage.readAllEntries().flatMap((e) => {
        const meta = e.doc.meta;
        const first = e.doc['prompt-queue']?.[0] as unknown as Record<string, unknown> | undefined;
        if (!first) { return []; }
        const pr = first['process-run'] as { todoId?: string; run?: string } | undefined;
        const todos = [pr?.todoId, first['todo-id-pattern'], first['repeat-todo-id']].filter((t): t is string => typeof t === 'string' && !!t);
        return [{ ...(meta.quest ? { quest: meta.quest } : {}), run: String(pr?.run ?? first.run ?? 'default'), status: String(meta.status ?? 'staged'), todos }];
    });
}
