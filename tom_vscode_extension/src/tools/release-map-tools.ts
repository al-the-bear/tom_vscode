/**
 * `tomAi_getReleaseMap` (release_cycles 10_rcy8): the WORKSPACE RELEASE MAP's data as a read tool — the releases in work
 * of the workspace's quests (planned too with `includePlanned`), the edges between them (dependency changes,
 * synchronization points, partner todos, owed take-ins and replays) with their states, the cycles and the deadline
 * conflicts. Read-only; built by utils/releaseMap.ts from the release view.
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { buildReleaseMap, type ReleaseMap } from '../utils/releaseMap';
import type { ReleaseViewAnswer } from '../utils/releaseView';

export interface ReleaseMapInput { quest?: string; includePlanned?: boolean }

/** The release view the tool reads; replaceable in a test. */
export type ReleaseMapViewPort = () => ReleaseViewAnswer | undefined;

const liveView: ReleaseMapViewPort = () => {
    const { liveReleaseViewSources } = require('./releaseViewLive') as typeof import('./releaseViewLive');
    const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
    const sources = liveReleaseViewSources();
    return sources ? buildReleaseView(sources, { releasedLimit: 'all' }) : undefined;
};

/** The tool's answer: the map, `{ok: false}` without a release view. */
export function getReleaseMapImpl(input: ReleaseMapInput, view: ReleaseMapViewPort = liveView): string {
    const answer = view();
    if (!answer) { return JSON.stringify({ ok: false, code: 'noReleaseView', error: 'This window has no Tom root or no _ai: there are no releases to map.' }); }
    const map: ReleaseMap = buildReleaseMap(answer, { ...(input.quest ? { quest: input.quest } : {}), includePlanned: input.includePlanned === true });
    return JSON.stringify({ ok: true, ...map });
}

export const GET_RELEASE_MAP_TOOL: SharedToolDefinition<ReleaseMapInput> = {
    name: 'tomAi_getReleaseMap',
    displayName: 'Get Release Map',
    description:
        'The WORKSPACE RELEASE MAP as data: every release in work of the workspace\'s quests (`includePlanned`: the planned ones too; `quest`: only that quest\'s releases own edges), '
        + 'and the edges between them — `dependency` (a dependency change, to the provider\'s release or its quest), `syncPoint`, `partner` (todos placed in another quest\'s lane), '
        + '`owed` (a take-in or replay between lines) — each with its state (agreed, open, atRisk, refused) and the entry it comes from; the `cycles` and the `deadlineConflicts` '
        + '(a provider release planned after the needed-by date). Answers `{ok, nodes: [{id, kind, label, quest, product, version, status, light, column, row}], edges: [{id, kind, from, to, state, label, source, neededBy, available, deadlineConflict, cycle, broken}], cycles, deadlineConflicts, quests, products, columns}`. Read-only.',
    tags: ['release', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            quest: { type: 'string', description: 'Only the releases of this quest own edges (their edges still reach other quests).' },
            includePlanned: { type: 'boolean', description: 'The planned releases too. Default false.' },
        },
    },
    execute: async (input) => getReleaseMapImpl(input ?? {}),
};

export const RELEASE_MAP_TOOLS = [GET_RELEASE_MAP_TOOL];
