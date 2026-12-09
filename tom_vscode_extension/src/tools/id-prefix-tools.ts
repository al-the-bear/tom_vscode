/**
 * Date-based id-prefix tool.
 *
 * Hand-authored ids (quest todos, session todos, issues, tests) used to collide:
 * two sessions — or two machines — inventing `vex1` on different days produced
 * the same id for unrelated work, and the `_ai` layer is shared fleet-wide, so
 * the collision surfaced only after a merge.
 *
 * This tool stamps a short, letters-only code derived from the current date so
 * a base id like `vex1` becomes `vex1_agäo`. The code is:
 *
 *   - **unique enough** — it changes every clock hour, so two ids authored in
 *     different hours can never collide even if the base number repeats;
 *   - **deterministic** — every call within the same hour returns the same
 *     code, so re-running a step reproduces the id instead of inventing a
 *     second one;
 *   - **letters only** — safe in filenames, YAML keys and anchors, and visually
 *     distinct from the numeric part of the base id.
 *
 * Positional encoding (each position independent):
 *
 *   | # | Field | Mapping                                             |
 *   |---|-------|-----------------------------------------------------|
 *   | 1 | year  | `a`=2026, `b`=2027, … `z`=2051                       |
 *   | 2 | month | `a`=January … `l`=December                           |
 *   | 3 | day   | `a`=1 … `z`=26, then `ä`=27, `ñ`=28, `ö`=29, `ß`=30, `ü`=31 |
 *   | 4 | hour  | `a`=0 … `x`=23 (24-hour clock)                       |
 *
 * Local calendar fields are used deliberately: someone generating an id at
 * 14:00 expects the 14:00 letter regardless of the machine's UTC offset.
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { buildIdPrefix, describeIdPrefixParts } from '../utils/idPrefix';

export { buildIdPrefix, describeIdPrefixParts, ID_PREFIX_FIRST_YEAR, ID_PREFIX_LAST_YEAR, type IdPrefixParts } from '../utils/idPrefix';

// ===========================================================================
// Tool surface
// ===========================================================================

/** `tomAi_generateIdPrefix` takes no input — the code comes from the clock. */
export type GenerateIdPrefixInput = Record<string, never>;

/** Build the tool's JSON response for `date`. Exported for testing. */
export function generateIdPrefixImpl(date: Date): string {
    try {
        const prefix = buildIdPrefix(date);
        const parts = describeIdPrefixParts(date);
        return JSON.stringify({
            ok: true,
            prefix,
            parts,
            usage:
                'Append the prefix to the base id the user gave you, separated ' +
                'by an underscore, then add any descriptive tail after a hyphen: ' +
                `<baseId>_${prefix}-<short-description>.`,
            example: `vex1_${prefix}-add-retry-backoff`,
        });
    } catch (e) {
        return JSON.stringify({ ok: false, error: (e as Error).message });
    }
}

export const GENERATE_ID_PREFIX_DESCRIPTION =
    'Generate the short, letters-only date code used to make hand-authored ids ' +
    'collision-free. **Always call this before inventing an id** for a quest ' +
    'todo, session todo, issue, test or any other id the user asks you to ' +
    'create — never guess the code, and never reuse one from earlier in the ' +
    'conversation. The user supplies a base id (e.g. `vex1`); you append the ' +
    'returned prefix after it: `vex1_<prefix>-optional-description`. ' +
    'The code is 4 letters derived from the current local date — ' +
    'position 1 = year (a=2026, b=2027, …), 2 = month (a=January … l=December), ' +
    '3 = day of month (a=1 … z=26, ä=27, ñ=28, ö=29, ß=30, ü=31), ' +
    '4 = hour (a=0 … x=23). It is deterministic within a clock hour, so two ' +
    'calls in the same hour return the same code by design. ' +
    'Response: `{ok, prefix, parts: {year, month, day, hour, yearLetter, ' +
    'monthLetter, dayLetter, hourLetter}, usage, example}`.';

export const GENERATE_ID_PREFIX_TOOL: SharedToolDefinition<GenerateIdPrefixInput> = {
    name: 'tomAi_generateIdPrefix',
    displayName: 'Generate Id Prefix',
    description: GENERATE_ID_PREFIX_DESCRIPTION,
    tags: ['ids', 'quest', 'todos', 'tom-ai-chat'],
    readOnly: true,
    canBeReferencedInPrompt: true,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => generateIdPrefixImpl(new Date()),
};

// ===========================================================================
// Master list
// ===========================================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ID_PREFIX_TOOLS: SharedToolDefinition<any>[] = [
    GENERATE_ID_PREFIX_TOOL,
];
