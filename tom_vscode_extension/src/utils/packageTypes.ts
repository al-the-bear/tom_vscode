/**
 * Package-type guidelines (collab_execution 07_cex6, part guidelines § 3): what a package's types send when a todo
 * names it. Pure.
 *
 * - **The store** is `_ai/aspect_guidelines/package_types/` ({@link PACKAGE_TYPES_FOLDER}): one `<type>.md` per type,
 *   the type's guideline text, sent once when a todo names a package of that type; and `package_types.yaml`
 *   ({@link PACKAGE_TYPES_FILE}; schema `package-types.schema.json`) with per type its `language` (the tab's
 *   grouping), its `label` and an optional `aspects` map in the level format (`flutter: {aspects: {dart: [flutter]}}`).
 *   A type with neither file nor entry sends nothing.
 * - **A package's types** are its language, its standard natures as buildkit detects them and its custom natures
 *   (`natures:` of its `buildkit.yaml`; utils/aspectChainLevels.ts projectPackageTypes).
 * - **The texts** ({@link packageTypesText}): the types' texts under `## Package guidelines`, one `### <label>` each.
 * - **The tab** ({@link packageTypeGroups}): the types grouped by language, the workspace's types first.
 */

import { isAspectName, parseAspectValue, type AspectChoiceValue } from './aspectGuidelines';
import { projectPackageTypes } from './aspectChainLevels';

/** The folder of `_ai/aspect_guidelines/` that holds the package types (no aspect). */
export const PACKAGE_TYPES_FOLDER = 'package_types';
/** The types' definitions in that folder. */
export const PACKAGE_TYPES_FILE = 'package_types.yaml';
/** The heading the types' texts are sent under. */
export const PACKAGE_TYPES_HEADING = '## Package guidelines';

/** One package type as the store holds it. */
export interface PackageType {
    type: string;
    language?: string;
    label?: string;
    /** Its aspect choices in the level format (the package-types level). */
    aspects?: Record<string, AspectChoiceValue>;
    /** Its own guideline text (`<type>.md`). */
    text?: string;
}

/** The standard types buildkit knows, by the language they belong to (the tab's *Show all known types*). */
/* eslint-disable @typescript-eslint/naming-convention -- buildkit's nature names */
export const KNOWN_PACKAGE_TYPES: Readonly<Record<string, string>> = {
    dart: 'dart', dart_package: 'dart', dart_console: 'dart', flutter: 'dart', d4rt: 'dart', reflection: 'dart',
    typescript: 'typescript', vscode_extension: 'typescript', javascript: 'javascript',
    python: 'python', java: 'java', go: 'go', rust: 'rust', scala: 'scala', c: 'c', cpp: 'cpp',
};
/* eslint-enable @typescript-eslint/naming-convention */

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `package_types.yaml` and the `<type>.md` texts read as the store's types, with the problems found. */
export function buildPackageTypes(yaml: unknown, texts: Readonly<Record<string, string>>): { types: PackageType[]; problems: string[] } {
    const problems: string[] = [];
    const byType = new Map<string, PackageType>();
    if (yaml !== undefined && yaml !== null && !isMap(yaml)) {
        problems.push(`${PACKAGE_TYPES_FILE}: a map of package type → {language?, label?, aspects?}`);
    }
    for (const [type, raw] of Object.entries(isMap(yaml) ? yaml : {})) {
        if (!isAspectName(type)) { problems.push(`${PACKAGE_TYPES_FILE}: "${type}" is no type name`); continue; }
        if (raw !== null && raw !== undefined && !isMap(raw)) { problems.push(`${PACKAGE_TYPES_FILE}: ${type}: a map with language, label, aspects`); continue; }
        const entry: PackageType = { type };
        const r = (raw ?? {}) as Record<string, unknown>;
        if (typeof r.language === 'string' && r.language.trim()) { entry.language = r.language.trim(); }
        if (typeof r.label === 'string' && r.label.trim()) { entry.label = r.label.trim(); }
        if (r.aspects !== undefined) {
            if (!isMap(r.aspects)) { problems.push(`${PACKAGE_TYPES_FILE}: ${type}: aspects must map an aspect to a choice, a list or "remove"`); } else {
                const aspects: Record<string, AspectChoiceValue> = {};
                for (const [aspect, value] of Object.entries(r.aspects)) {
                    if (isAspectName(aspect) && parseAspectValue(value)) { aspects[aspect] = value as AspectChoiceValue; } else {
                        problems.push(`${PACKAGE_TYPES_FILE}: ${type}: aspects.${aspect}: a choice, a list of choices (all with "+" to add) or "remove"`);
                    }
                }
                if (Object.keys(aspects).length) { entry.aspects = aspects; }
            }
        }
        byType.set(type, entry);
    }
    for (const [type, text] of Object.entries(texts)) {
        if (!isAspectName(type)) { problems.push(`${type}.md: no type name`); continue; }
        byType.set(type, { ...(byType.get(type) ?? { type }), ...(text.trim() ? { text } : {}) });
    }
    return { types: [...byType.values()].sort((a, b) => a.type.localeCompare(b.type)), problems };
}

/** A package type's short description (07_cex7): the first line of its text with text, its heading marks taken off; '' without text. */
export function packageTypeDescription(text: string | undefined): string {
    const line = (text ?? '').split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? '';
    return line.replace(/^#+\s*/, '');
}

/** The aspect choices of `type` in the store (the package-types level's input); undefined when it has none. */
export function packageTypeChoicesOf(types: readonly PackageType[], type: string): Record<string, AspectChoiceValue> | undefined {
    return types.find((t) => t.type === type)?.aspects;
}

/** The texts of `typesNamed` (a todo's packages' types), each once, in that order, under {@link PACKAGE_TYPES_HEADING}; '' when none has one. */
export function packageTypesText(typesNamed: readonly string[], types: readonly PackageType[]): string {
    const parts = [...new Set(typesNamed)]
        .map((name) => types.find((t) => t.type === name))
        .filter((t): t is PackageType => !!t?.text?.trim())
        .map((t) => `### ${t.label ?? t.type}\n\n${t.text!.trim()}`);
    return parts.length ? [PACKAGE_TYPES_HEADING, ...parts].join('\n\n') : '';
}

/** A project as the tab counts it. */
export interface TypedProject {
    name: string;
    path?: string;
    language?: string;
    type?: string;
    natures?: readonly string[];
    customNatures?: readonly string[];
}

/** One row of the Package guidelines tab. */
export interface PackageTypeRow {
    type: string;
    label: string;
    language: string;
    /** The workspace has a project of this type. */
    inWorkspace: boolean;
    /** A custom nature of some project (`natures:` of its buildkit.yaml). */
    custom: boolean;
    /** The projects of this type, by name. */
    projects: string[];
    text: string;
    /** The first line of its text (07_cex7). */
    description: string;
    aspects: Record<string, AspectChoiceValue>;
}

/**
 * The tab's rows grouped by language: the workspace's types (custom natures among them) and the store's, and with
 * `showAll` every type buildkit knows. The groups with a workspace type come first; in a group, the workspace's types
 * first, then by name. A type's language: its entry's, else the one buildkit knows, else its projects', else
 * `other`.
 */
export function packageTypeGroups(input: { types: readonly PackageType[]; projects: readonly TypedProject[]; showAll?: boolean }): Array<{ language: string; rows: PackageTypeRow[] }> {
    const projectsOf = new Map<string, string[]>();
    const languageOf = new Map<string, string>();
    const custom = new Set<string>();
    for (const p of input.projects) {
        for (const t of projectPackageTypes(p)) {
            projectsOf.set(t, [...(projectsOf.get(t) ?? []), p.name]);
            if (p.language && !languageOf.has(t)) { languageOf.set(t, p.language); }
        }
        for (const c of p.customNatures ?? []) { custom.add(c); }
    }
    const names = new Set<string>([...projectsOf.keys(), ...input.types.map((t) => t.type), ...(input.showAll ? Object.keys(KNOWN_PACKAGE_TYPES) : [])]);
    const rows: PackageTypeRow[] = [...names].map((type) => {
        const stored = input.types.find((t) => t.type === type);
        return {
            type,
            label: stored?.label ?? type,
            language: stored?.language ?? KNOWN_PACKAGE_TYPES[type] ?? languageOf.get(type) ?? 'other',
            inWorkspace: projectsOf.has(type),
            custom: custom.has(type),
            projects: [...(projectsOf.get(type) ?? [])].sort(),
            text: stored?.text ?? '',
            description: packageTypeDescription(stored?.text),
            aspects: { ...(stored?.aspects ?? {}) },
        };
    });
    const groups = new Map<string, PackageTypeRow[]>();
    for (const r of rows) { groups.set(r.language, [...(groups.get(r.language) ?? []), r]); }
    const byRow = (a: PackageTypeRow, b: PackageTypeRow): number => Number(b.inWorkspace) - Number(a.inWorkspace) || a.type.localeCompare(b.type);
    return [...groups.entries()]
        .map(([language, list]) => ({ language, rows: list.sort(byRow) }))
        .sort((a, b) => Number(b.rows.some((r) => r.inWorkspace)) - Number(a.rows.some((r) => r.inWorkspace)) || a.language.localeCompare(b.language));
}

/** `package_types.yaml` with `type`'s entry set to `entry` (its `aspects` dropped when empty; an empty entry removes the type). */
export function withPackageTypeEntry(yaml: unknown, type: string, entry: { language?: string; label?: string; aspects?: Record<string, AspectChoiceValue> }): Record<string, unknown> {
    const out: Record<string, unknown> = isMap(yaml) ? { ...yaml } : {};
    const clean: Record<string, unknown> = {
        ...(entry.language ? { language: entry.language } : {}),
        ...(entry.label ? { label: entry.label } : {}),
        ...(entry.aspects && Object.keys(entry.aspects).length ? { aspects: entry.aspects } : {}),
    };
    if (Object.keys(clean).length) { out[type] = clean; } else { delete out[type]; }
    return out;
}
