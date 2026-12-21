/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention -- the live ports load the window's modules (classes among them) on use */
/**
 * The live wiring of the release-tagged event (services/releaseEvents.ts, 08a_rcy6): the document store's hook on
 * release documents written through it (`setPrmWriteHook`) raises the event when the write set the status to
 * `released`; the ports read the product's releases from their `PRM`s (the TypeScript runtime), the phase from the
 * release todo, route the event item through the release event routing (utils/releaseEventRouting.ts, the agent
 * messages' delivery — a closed window's inbox included), and record an owed replay with `tomAi_replay`'s `owe`.
 */

import * as fs from 'fs';
import * as path from 'path';

import { raiseReleaseTagged, releasedByWrite, type ProductRelease, type ReleaseEventPorts } from '../services/releaseEvents';

type SpecReleaseLike = { release: { product: string | null; version: string | null; status: string | null; line: string | null; base: string | null; takenIn: ReadonlyArray<{ version: string | null }>; replays: ReadonlyArray<{ version: string | null }>; owedReplays: ReadonlyArray<{ version: string | null }> } };

/** A `PRM` text read as a release, or undefined. */
function readRelease(text: string): SpecReleaseLike | undefined {
    try {
        const { SpecDocument, specReleaseOfPrm } = require('tom_som_typescript_runtime') as typeof import('tom_som_typescript_runtime');
        const { SomModelService } = require('../services/som-model-service') as typeof import('../services/som-model-service');
        const service = SomModelService.instance;
        return (specReleaseOfPrm(service.model, SpecDocument.fromYaml(text, service.metaTree('PRM'))) as unknown as SpecReleaseLike) ?? undefined;
    } catch { return undefined; }
}

/** The live ports (see the module comment). */
export function liveReleaseEventPorts(): ReleaseEventPorts {
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    const questsRoot = WsPaths.ai('quests') ?? '';
    const questOf = (product: string): string | undefined => {
        const { readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
        let quests: string[] = [];
        try { quests = fs.readdirSync(questsRoot); } catch { return undefined; }
        return quests.find((q) => readQuestProducts(questsRoot, q).some((p) => p.id === product));
    };
    return {
        releases: (product) => {
            const quest = questOf(product);
            if (!quest) { return []; }
            const { productFolders } = require('./releaseCandidatesLive') as typeof import('./releaseCandidatesLive');
            const { productReleases } = require('../utils/productFolder') as typeof import('../utils/productFolder');
            const { releasePrmOf } = require('./spec-release-tools') as typeof import('./spec-release-tools');
            const f = productFolders(quest, product);
            if (!f) { return []; }
            const out: ProductRelease[] = [];
            for (const version of productReleases(f.specRoot)) {
                const prm = releasePrmOf(path.join(f.releasesDir, version), product);
                const rel = prm ? readRelease(fs.readFileSync(prm, 'utf8'))?.release : undefined;
                if (!rel) { continue; }
                const handled = [...rel.takenIn, ...rel.replays, ...rel.owedReplays].map((x) => x.version ?? '').filter(Boolean);
                out.push({ release: `${product}@${version}`, version, status: rel.status ?? '', ...(rel.line ? { line: rel.line } : {}), ...(rel.base ? { base: rel.base } : {}), quest, handled });
            }
            return out;
        },
        phaseOf: (quest, release) => (require('./release-takein-tools') as typeof import('./release-takein-tools')).liveReleasePhase(quest, release),
        notify: async (quest, release, text, data) => {
            const messages = (require('./agentMessagesLive') as typeof import('./agentMessagesLive')).liveAgentMessages();
            if (!messages) { return 'none'; }
            const { liveTodoResolver, liveRouteEvent } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
            const relTodo = liveTodoResolver().liveEntries(quest).find((t) => t.entry.group_kind === 'release' && t.entry.release === release);
            const targets = relTodo ? liveRouteEvent(quest, String(relTodo.entry.id)) : [];
            const where = targets.length ? targets : [{ quest, run: 'quest-master' }];
            const delivered: string[] = [];
            for (const t of where) { delivered.push((await messages.delivery.sendEvent({ quest: t.quest, run: t.run }, text, { data, release })).delivered); }
            return delivered.join(', ');
        },
        owe: async (items, onto) => {
            const { replayImpl } = require('./release-takein-tools') as typeof import('./release-takein-tools');
            const { liveReleaseDeps } = require('./spec-release-tools') as typeof import('./spec-release-tools');
            const r = JSON.parse(await replayImpl({ ...liveReleaseDeps(), releasePhase: () => undefined, inReleaseLane: () => true }, { items, onto, owe: true })) as { ok?: boolean; error?: string };
            return { ok: r.ok === true, ...(r.error ? { error: r.error } : {}) };
        },
    };
}

/**
 * Install the hook (activation): a release document written through the store whose status the write set to
 * `released` raises the release-tagged event, reported to the output channel.
 */
export function installReleaseTaggedHook(log: (line: string) => void = () => undefined): void {
    const { setPrmWriteHook } = require('../services/som-document-store') as typeof import('../services/som-document-store');
    setPrmWriteHook((file, before, after) => {
        const was = readRelease(before)?.release.status ?? undefined;
        const now = readRelease(after)?.release;
        if (!now?.product || !now.version || !releasedByWrite(was ?? undefined, now.status ?? undefined)) { return; }
        void raiseReleaseTagged(liveReleaseEventPorts(), now.product, now.version)
            .then((out) => {
                // The releases that must take it in or owe its replay: USER NOTIFICATIONS (10_rcy10).
                try {
                    const { emitNotifications } = require('../services/notificationLog') as typeof import('../services/notificationLog');
                    emitNotifications((require('../services/releaseNotifications') as typeof import('../services/releaseNotifications')).takeInOwedDrafts(`${now.product}@${now.version}`, out));
                } catch { /* the log is not configured */ }
                if (out.length) { log(`Release tagged ${now.product}@${now.version} (${path.basename(file)}): ${out.map((o) => `${o.release} ${o.action}${o.error ? ` (${o.error})` : ''}`).join('; ')}`); } })
            .catch((e) => log(`Release tagged ${now.product}@${now.version}: the event failed: ${(e as Error).message}`));
    });
}
