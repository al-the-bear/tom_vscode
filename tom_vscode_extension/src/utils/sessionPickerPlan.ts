/**
 * What the session picker offers and what it creates — pure, so every path
 * can be tested without VS Code (src/handlers/sessionPicker.ts shows these
 * choices in quick picks).
 *
 * - {@link lifetimeChoices}: the three lifetimes, worded for a session with
 *   or without a base.
 * - {@link profileChoices}: the Anthropic profiles as the ANTHROPIC panel lists
 *   them (`(no API key)` marks included), plus "No profile" and, for a based
 *   session, "As the base".
 * - {@link trailChoices}: the required "Contributes to trail and memory?"
 *   step (Yes / No, nothing preselected; dismissing it cancels the creation).
 * - {@link newSessionOptions}: the `createSession` options for the choices
 *   made; the file is written at once, the conversation starts on first use.
 * - {@link sessionLabel}: how a session reads where it is shown (the ANTHROPIC
 *   panel's session button): name, base, lifetime, model.
 */

import type { SessionMode, SessionRecord } from './agentSdkSessions';
import { lookupProfile, pinnedProfileOf, type ProfileSection } from './sessionSpecs';

export interface LifetimeChoice {
    label: string;
    description: string;
    mode: SessionMode;
}

/** The lifetimes, in the order the picker shows them. */
export function lifetimeChoices(basedOn: string | undefined): LifetimeChoice[] {
    const from = basedOn ? `from "${basedOn}"` : 'fresh';
    return [
        {
            label: 'One conversation',
            description: basedOn
                ? `its first prompt starts from "${basedOn}"'s conversation; later prompts continue the new session`
                : 'every prompt continues it',
            mode: 'continue',
        },
        {
            label: 'New for every prompt',
            description: `every prompt starts ${from}; prompts never change the context of the ones after them`,
            mode: 'per-prompt',
        },
        {
            label: 'New for every queue iteration',
            description: `each repeat round or prefix todo starts ${from}; its pre-prompts and follow-ups continue it`,
            mode: 'per-iteration',
        },
    ];
}

/** What the profile step chose. */
export type ProfileChoice = { kind: 'none' } | { kind: 'base' } | { kind: 'profile'; id: string };

export interface ProfileChoiceItem {
    label: string;
    description: string;
    choice: ProfileChoice;
}

/** A profile as the panel lists it (src/utils/anthropicApiKeyCheck.ts profileKeyStates). */
export interface ListedProfile {
    id: string;
    name: string;
    noApiKey: boolean;
}

/**
 * The profile step (profkind1): "Not pinned" (the session follows the run's and
 * the quest's default profile), "As the base (<profile>)" when the base pins
 * one, then every profile with its model and its `(no API key)` mark — a
 * chosen profile is pinned to the session.
 */
export function profileChoices(
    profiles: readonly ListedProfile[],
    section: ProfileSection | undefined,
    base: SessionRecord | undefined,
): ProfileChoiceItem[] {
    const items: ProfileChoiceItem[] = [
        { label: 'Not pinned', description: 'prompts run with the queue item\'s profile, else the run\'s, else the quest default (the panel: its own)', choice: { kind: 'none' } },
    ];
    const basePinned = pinnedProfileOf(base);
    if (basePinned) {
        items.push({
            label: `As the base (${basePinned})`,
            description: `pinned · ${base?.model ?? lookupProfile(section, basePinned)?.model ?? ''}`,
            choice: { kind: 'profile', id: basePinned },
        });
    }
    for (const p of profiles) {
        const model = lookupProfile(section, p.id)?.model;
        items.push({
            label: p.name + (p.noApiKey ? ' (no API key)' : ''),
            description: [p.id, model].filter(Boolean).join(' · '),
            choice: { kind: 'profile', id: p.id },
        });
    }
    return items;
}

/** What `createSession` gets for the choices made. */
export interface NewSessionOptions {
    basedOn?: string;
    mode: SessionMode;
    /** The profile pinned to the session; unset or null: none (profkind1: a base's is never taken over). */
    profile?: { id: string; model?: string } | null;
    /** The trail step's answer; unset: the base's setting, without a base true. */
    contributesToTrailAndMemory?: boolean;
}

/**
 * The options for a new session. "Not pinned" writes no profile; a chosen
 * profile (or the base's pinned one) is pinned with its model.
 */
export interface TrailChoiceItem {
    label: string;
    description: string;
    contributes: boolean;
}

/** The trail step's question, shown as the quick pick's title. */
export const TRAIL_CHOICE_TITLE = 'Contributes to trail and memory?';

/**
 * The trail step: Yes / No, in that order, neither preselected. Yes: the
 * session's turns go into the host trail and so into memory and the history;
 * No: they go into neither.
 */
export function trailChoices(): TrailChoiceItem[] {
    return [
        { label: 'Yes', description: 'its prompts and answers go into this machine\'s trail, memory and the quest history', contributes: true },
        { label: 'No', description: 'its prompts and answers go into neither the trail nor memory nor the history', contributes: false },
    ];
}

export function newSessionOptions(
    basedOn: string | undefined,
    mode: SessionMode,
    choice: ProfileChoice,
    section: ProfileSection | undefined,
    contributesToTrailAndMemory?: boolean,
): NewSessionOptions {
    const out: NewSessionOptions = {
        ...(basedOn ? { basedOn } : {}),
        mode,
        ...(contributesToTrailAndMemory !== undefined ? { contributesToTrailAndMemory } : {}),
    };
    if (choice.kind === 'profile') {
        const p = lookupProfile(section, choice.id);
        out.profile = { id: choice.id, ...(p?.model ? { model: p.model } : {}) };
    } else if (choice.kind === 'none' && basedOn) {
        out.profile = null;
    }
    return out;
}

/** How a session reads on a button: `name based on X (per iteration) · model`, and a sentence for its tooltip. */
export function sessionLabel(name: string, record: SessionRecord | undefined): { label: string; tooltip: string } {
    const mode = record?.mode ?? 'continue';
    const lifetime = mode === 'per-prompt' ? 'per prompt' : mode === 'per-iteration' ? 'per iteration' : '';
    const pinned = pinnedProfileOf(record);
    const model = record?.model ?? pinned;
    const label = name
        + (record?.basedOn ? ` based on ${record.basedOn}` : '')
        + (lifetime ? ` (${lifetime})` : '')
        + (model ? ` · ${model}` : '');
    const tooltip = `Session ${name}`
        + (record?.basedOn ? `, based on ${record.basedOn}` : '')
        + (mode === 'per-prompt' ? ', started again for every prompt' : mode === 'per-iteration' ? ', started again for every queue iteration' : '')
        + (pinned ? `, profile ${pinned} pinned${record?.model ? ` (${record.model})` : ''}` : '');
    return { label, tooltip };
}

/** A session as a process definition writes it: a name, or `{name, basedOn, mode, profile}`. */
export type DefinitionSessionSpec = string | { name: string; basedOn?: string; mode?: SessionMode; profile?: string };

/**
 * The spec a process definition stores for the choices made in the picker
 * (the process editor edits the definition only; Proceed creates the file).
 * The smallest form: a bare name when nothing else is set; `continue` and
 * "as the base" / "no profile" are left out (a session created from the spec
 * then takes its base's profile, if any).
 */
export function definitionSpecFromChoices(
    name: string,
    basedOn: string | undefined,
    mode: SessionMode,
    choice: ProfileChoice,
): DefinitionSessionSpec {
    const spec = {
        name,
        ...(basedOn ? { basedOn } : {}),
        ...(mode !== 'continue' ? { mode } : {}),
        ...(choice.kind === 'profile' ? { profile: choice.id } : {}),
    };
    return Object.keys(spec).length === 1 ? name : spec;
}
