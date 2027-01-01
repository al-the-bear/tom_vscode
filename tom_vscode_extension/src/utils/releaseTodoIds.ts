/**
 * The ids of a release's todos (TD-101, TD-106; root guideline `tom_specs_phases_and_todos.md` § 3): the version and the
 * phase number written with hyphens for dots, every id with a date code and a description. Pure.
 *
 * | Todo | Id |
 * | --- | --- |
 * | the release todo | `<product>_r<version>_<date code>-<description>`, e.g. `tom_uam_r1-0-0_<code>-tom-uam-initial` |
 * | a release phase todo | `<product>_r<version>_p<phase>_<date code>-<description>`, e.g. `tom_uam_r1-0-0_p3-1_<code>-detailed-specifications` |
 *
 * - **The phase number** ({@link releasePhaseNumber}) comes from the process's phase id: `phase3-2` → `3-2`; `phase3` →
 *   `3-1` when the process also has `phase3-2` (the phase's first part), else `3` (`phase7` → `7`); `phasee` → `e`.
 * - **The description** ({@link idDescription}) is the title's words: without a lead-in *Phase 3.1 —* and without a
 *   closing *of Tom UAM 1.0.0* naming the release, so *Phase 3.1 — Detailed Specifications of Tom UAM 1.0.0* gives
 *   `detailed-specifications`.
 */

import { titleSlug } from './runningGroupTargets';

/** `1.0.0` → `1-0-0`. */
export function versionPart(version: string): string {
    return version.trim().replace(/\./g, '-');
}

/**
 * The phase number of release phase `phase` (a phase id of the release's process, e.g. `phase3`), with hyphens for
 * dots; `processPhases`: every phase id of the process (a phase with parts gets `-1` for its first).
 */
export function releasePhaseNumber(phase: string, processPhases: readonly string[] = []): string {
    const id = phase.trim();
    // Lower case: an id holds no capitals (the todo schema's id pattern).
    const n = ((id.startsWith('phase') ? id.slice('phase'.length) : id).replace(/\./g, '-') || id).toLowerCase();
    if (!n.includes('-') && processPhases.includes(`${id}-2`)) { return `${n}-1`; }
    return n;
}

/** The phase number as a title writes it: `3-1` → `3.1`, `e-off` stays. */
export function phaseNumberTitle(number: string): string {
    return /^\d+(-\d+)*$/.test(number) ? number.replace(/-/g, '.') : number;
}

/** The description of an id, from `title` (see the module comment); `fallback` when no word is left. */
export function idDescription(title: string, version: string, fallback: string): string {
    let text = title.trim();
    // A lead-in "Phase 3.1 — " (or any head before an em or en dash).
    const dash = text.search(/\s[—–]\s/);
    if (dash >= 0) { text = text.slice(dash + 3); }
    // A closing clause naming the release: "… of Tom UAM 1.0.0", "… of tom_uam@1.0.0".
    const v = version.trim().replace(/\./g, '\\.');
    text = text.replace(new RegExp(`\\s+(of|for)\\s+.*\\b${v}\\b.*$`, 'i'), '');
    // The version itself, and a `<product>@` left by it.
    text = text.replace(new RegExp(`[A-Za-z0-9_]*@?\\b${v}\\b`, 'g'), ' ').trim();
    const slug = titleSlug(text);
    return slug === 'todo' && !/\btodo\b/i.test(text) ? titleSlug(fallback) : slug;
}

/** The release todo's id: `<product>_r<version>_<date code>-<description of the title>`. */
export function releaseTodoId(product: string, version: string, dateCode: string, title: string): string {
    return `${product}_r${versionPart(version)}_${dateCode}-${idDescription(title, version, product)}`;
}

/** A release phase todo's id: `<product>_r<version>_p<phase>_<date code>-<description of the title>`. */
export function releasePhaseTodoId(product: string, version: string, phase: string, processPhases: readonly string[], dateCode: string, title: string): string {
    const number = releasePhaseNumber(phase, processPhases);
    return `${product}_r${versionPart(version)}_p${number}_${dateCode}-${idDescription(title, version, `phase ${number}`)}`;
}

/** The title a release phase todo gets when none is given: `Phase 3.1 of tom_uam@1.0.0`. */
export function defaultPhaseTodoTitle(release: string, phase: string, processPhases: readonly string[]): string {
    return `Phase ${phaseNumberTitle(releasePhaseNumber(phase, processPhases))} of ${release}`;
}
