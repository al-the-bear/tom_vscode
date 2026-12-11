/**
 * The owner's partner placements on disk (release_cycles 02b_rcy7): `_ai/quests/<quest>/config/partner-placements.<quest>.yaml`
 * (utils/releaseTodoMembers.ts reads and writes the text). The walks read which members a partner runs
 * ({@link livePartnersOf}); the partner tools write the placements.
 */

import * as fs from 'fs';
import * as path from 'path';
import { WsPaths } from '../utils/workspacePaths';
import { parsePartnerPlacements, partnerOfMember, partnerPlacementsFile, partnerPlacementsText, type PartnerPlacement } from '../utils/releaseTodoMembers';

/** The placements file of `quest`; undefined without an `_ai` folder. */
export function partnerPlacementsPath(quest: string, questsRoot: string | undefined = WsPaths.ai('quests')): string | undefined {
    return questsRoot ? path.join(questsRoot, quest, 'config', partnerPlacementsFile(quest)) : undefined;
}

/** The placements of `quest` ([] without a file). */
export function readPartnerPlacements(quest: string, questsRoot?: string): PartnerPlacement[] {
    const file = partnerPlacementsPath(quest, questsRoot);
    if (!file) { return []; }
    try { return parsePartnerPlacements(fs.readFileSync(file, 'utf-8')); } catch { return []; }
}

/** Write the placements of `quest`. */
export function writePartnerPlacements(quest: string, placements: readonly PartnerPlacement[], questsRoot?: string): void {
    const file = partnerPlacementsPath(quest, questsRoot);
    if (!file) { throw new Error('There is no _ai folder in this workspace.'); }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, partnerPlacementsText(placements), 'utf-8');
}

/** The partner quest that runs member `id` of `quest`, or undefined: the owner walks it. */
export function livePartnerOf(quest: string, id: string, questsRoot?: string): string | undefined {
    return partnerOfMember(readPartnerPlacements(quest, questsRoot), id);
}
