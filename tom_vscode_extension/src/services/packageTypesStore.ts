/**
 * The package-type store on disk (07_cex6; the format: utils/packageTypes.ts): `_ai/aspect_guidelines/package_types/`
 * with `package_types.yaml` and one `<type>.md` per type. Read for every send that works a todo naming packages
 * (services/aspectChoiceLevels.ts the package-types level, the types' texts) and written by the Package guidelines
 * tab of the Aspect Guidelines editor.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

import { buildPackageTypes, PACKAGE_TYPES_FILE, PACKAGE_TYPES_FOLDER, withPackageTypeEntry, type PackageType } from '../utils/packageTypes';
import type { AspectChoiceValue } from '../utils/aspectGuidelines';

/** The schema of `package_types.yaml` below the top `.tom` (utils/generatedSchemas.ts). */
export const PACKAGE_TYPES_SCHEMA_REL = 'json-schema/aspect-guidelines/package-types.schema.json';

/** The package-type folder of the aspect store `dir`. */
export function packageTypesFolder(dir: string): string {
    return path.join(dir, PACKAGE_TYPES_FOLDER);
}

function readRawYaml(folder: string): { yaml: unknown; problems: string[] } {
    const file = path.join(folder, PACKAGE_TYPES_FILE);
    if (!fs.existsSync(file)) { return { yaml: undefined, problems: [] }; }
    try { return { yaml: parseYaml(fs.readFileSync(file, 'utf8')), problems: [] }; } catch (err) {
        return { yaml: undefined, problems: [`${PACKAGE_TYPES_FILE} does not read: ${(err as Error).message}`] };
    }
}

/** The package types of the aspect store `dir` (none without the folder), with the problems found. */
export function readPackageTypes(dir: string | undefined): { types: PackageType[]; problems: string[] } {
    if (!dir) { return { types: [], problems: [] }; }
    const folder = packageTypesFolder(dir);
    const texts: Record<string, string> = {};
    let names: string[] = [];
    try { names = fs.readdirSync(folder); } catch { return { types: [], problems: [] }; }
    for (const f of names) {
        if (!f.endsWith('.md') || f.startsWith('.')) { continue; }
        try { texts[f.slice(0, -3)] = fs.readFileSync(path.join(folder, f), 'utf8'); } catch { /* gone meanwhile */ }
    }
    const raw = readRawYaml(folder);
    const built = buildPackageTypes(raw.yaml, texts);
    return { types: built.types, problems: [...raw.problems, ...built.problems] };
}

/** What the tab writes for one type: its text (`''` deletes `<type>.md`) and / or its entry's fields. */
export interface PackageTypeEdit {
    type: string;
    text?: string;
    language?: string;
    label?: string;
    aspects?: Record<string, AspectChoiceValue>;
}

/**
 * Write one type into the store `dir`: its `<type>.md` when `text` is given, its `package_types.yaml` entry when any
 * entry field is given (the others kept). `schemaRef` is written as the file's schema line.
 */
export function writePackageType(dir: string, edit: PackageTypeEdit, schemaRef?: string): void {
    if (!/^[^/\\\s](?:[^/\\\n\r]*[^/\\\s])?$/.test(edit.type) || edit.type === '.' || edit.type === '..') { throw new Error(`"${edit.type}" is no package type name`); }
    const folder = packageTypesFolder(dir);
    fs.mkdirSync(folder, { recursive: true });
    if (edit.text !== undefined) {
        const file = path.join(folder, `${edit.type}.md`);
        if (edit.text.trim()) { fs.writeFileSync(file, edit.text.endsWith('\n') ? edit.text : `${edit.text}\n`); } else if (fs.existsSync(file)) { fs.unlinkSync(file); }
    }
    if (edit.language !== undefined || edit.label !== undefined || edit.aspects !== undefined) {
        const raw = readRawYaml(folder);
        if (raw.problems.length) { throw new Error(raw.problems[0]); }
        const current = (raw.yaml && typeof raw.yaml === 'object' ? (raw.yaml as Record<string, unknown>)[edit.type] : undefined) as Record<string, unknown> | undefined;
        const merged = {
            language: edit.language ?? (typeof current?.language === 'string' ? current.language : undefined),
            label: edit.label ?? (typeof current?.label === 'string' ? current.label : undefined),
            aspects: edit.aspects ?? (current?.aspects as Record<string, AspectChoiceValue> | undefined),
        };
        const next = withPackageTypeEntry(raw.yaml, edit.type, merged);
        const body = Object.keys(next).length ? stringifyYaml(next) : '{}\n';
        fs.writeFileSync(path.join(folder, PACKAGE_TYPES_FILE), (schemaRef ? `# yaml-language-server: $schema=${schemaRef}\n` : '') + body);
    }
}

/** The live store's package types (`_ai/aspect_guidelines/package_types/`). */
export function liveReadPackageTypes(): { types: PackageType[]; problems: string[] } {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { liveAspectStore } = require('./aspectGuidelinesStore') as typeof import('./aspectGuidelinesStore');
    return readPackageTypes(liveAspectStore().dir);
}
