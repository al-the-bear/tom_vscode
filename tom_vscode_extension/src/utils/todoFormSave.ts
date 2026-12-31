/**
 * The todo detail form's save (questTodoPanel-handler `qtSaveTodo`):
 *
 * - whether a save would change anything — the panel skips the write (and answers saved) when it would not. Every
 *   field the form sends is compared, so a field's change alone is always written (a fixed list once left `due`,
 *   `role`, `profile` and the release fields out, and a change of only one of them was never saved);
 * - the form fields the todo schema constrains, checked before anything is written ({@link todoFormFieldError});
 * - the record as the form's All fields (YAML) section shows it ({@link todoRecordYaml}).
 */

import * as YAML from 'yaml';

/** The fields of the detail form, as `qtSaveTodo` sends them; compared even when the form leaves one out. */
export const TODO_FORM_FIELDS = [
    'title', 'status', 'priority', 'description', 'tags', 'dependencies', 'blocked_by', 'comprised_of', 'notes', 'scope',
    'references', 'decisions', 'created', 'completed_date', 'completed_by', 'user_action', 'repeat', 'remind', 'reminders', 'on_done',
    'blocked_until', 'remind_target', 'remind_prompt', 'claim_hold', 'claim_free', 'leases', 'ordered', 'estimate',
] as const;

/** Flags: written only as `true`; absent and false agree, and a form without the checkbox changes nothing. */
const FLAG_FIELDS: ReadonlySet<string> = new Set(['user_action', 'claim_hold', 'claim_free', 'ordered']);

/**
 * Fields a form without their section sends as undefined: nothing changes then (null clears them). `leases`: only a
 * group todo's form has it.
 */
const SECTION_FIELDS: ReadonlySet<string> = new Set(['repeat', 'remind', 'reminders', 'on_done', 'blocked_until', 'remind_target', 'remind_prompt', 'estimate', 'leases']);

/** A group todo's `leases` as the todo schema takes it (rmcfollow21); empty removes it. */
const GROUP_LEASES: ReadonlySet<string> = new Set(['whole-group', 'per-member']);

/** Absent, null, '' and [] are the same: no value. */
function normalise(value: unknown): unknown {
    if (value === undefined || value === null || value === '') { return null; }
    if (Array.isArray(value) && value.length === 0) { return null; }
    return value;
}

/** JSON with every object's keys sorted, so key order does not count. */
function canonical(value: unknown): string {
    return JSON.stringify(normalise(value), (_key, v: unknown) => {
        if (!v || typeof v !== 'object' || Array.isArray(v)) { return v; }
        const o = v as Record<string, unknown>;
        return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    });
}

/**
 * True when `form` (the detail form's values, `decisions` already normalised
 * as the writer stores them) holds nothing that differs from `current`: every
 * field of {@link TODO_FORM_FIELDS} and every other field the form sends.
 */
export function todoFormUnchanged(current: Record<string, unknown>, form: Record<string, unknown>): boolean {
    const fields = new Set<string>([...TODO_FORM_FIELDS, ...Object.keys(form).filter((k) => form[k] !== undefined)]);
    return [...fields].every((field) => {
        if (FLAG_FIELDS.has(field)) {
            return form[field] === undefined || (current[field] === true) === (form[field] === true);
        }
        if (SECTION_FIELDS.has(field) && form[field] === undefined) { return true; }
        return canonical(current[field]) === canonical(form[field]);
    });
}

/** A `blocked_until` condition as the todo schema takes it: `<package> >= <x.y.z>` (or `>`). */
export const BLOCKED_UNTIL_CONDITION = /^\s*[a-z0-9_]+\s*(>=|>)\s*\d+\.\d+\.\d+\s*$/;

/** An ISO-8601 duration as the todo schema's `estimate` takes it (`PT2H30M`, `P1D`). */
export const ISO_DURATION = /^P(?!$)(\d+Y)?(\d+M)?(\d+W)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+(\.\d+)?S)?)?$/;

/** `remind_target`: `<quest>/<run>`. */
const REMIND_TARGET = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_-]+$/;

/**
 * Why the form's values of the fields the todo schema constrains cannot be written, or undefined: `blocked_until`
 * (each `<package> >= <x.y.z>`), `estimate` (an ISO-8601 duration), `remind_target` (`<quest>/<run>`),
 * `remind_prompt` (text), `claim_hold` / `claim_free` / `ordered` (flags), `leases` (`whole-group` or `per-member`).
 * An empty value (null, '' or []) removes the field.
 */
export function todoFormFieldError(form: Record<string, unknown>): string | undefined {
    const bu = form.blocked_until;
    if (bu !== undefined && bu !== null) {
        if (!Array.isArray(bu)) { return 'blocked_until: a list of conditions, each "<package> >= <x.y.z>"'; }
        const bad = bu.filter((c) => typeof c !== 'string' || !BLOCKED_UNTIL_CONDITION.test(c));
        if (bad.length) { return `blocked_until: ${bad.map((c) => `"${String(c)}"`).join(', ')} — each is "<package> >= <x.y.z>" (or ">")`; }
    }
    const estimate = form.estimate;
    if (estimate !== undefined && estimate !== null && estimate !== '') {
        if (typeof estimate !== 'string' || !ISO_DURATION.test(estimate)) { return `estimate: "${String(estimate)}" is no ISO-8601 duration (e.g. PT2H, PT1H30M, P1D)`; }
    }
    const target = form.remind_target;
    if (target !== undefined && target !== null && target !== '') {
        if (typeof target !== 'string' || !REMIND_TARGET.test(target)) { return `remind_target: "${String(target)}" — the quest and run as <quest>/<run>`; }
    }
    const prompt = form.remind_prompt;
    if (prompt !== undefined && prompt !== null && typeof prompt !== 'string') { return 'remind_prompt: text'; }
    for (const flag of ['claim_hold', 'claim_free', 'ordered']) {
        if (form[flag] !== undefined && form[flag] !== null && typeof form[flag] !== 'boolean') { return `${flag}: true or false`; }
    }
    const leases = form.leases;
    if (leases !== undefined && leases !== null && leases !== '' && !(typeof leases === 'string' && GROUP_LEASES.has(leases))) {
        return `leases: "${String(leases)}" — whole-group (the group holds every member's resources from its first member to its last) or empty (each member's while it runs)`;
    }
    return undefined;
}

/**
 * The todo's whole record as YAML, read-only in the form's All fields (YAML) section: every field as read, the ones the
 * reader does not name (`_extra`: `migrated_from`, the Worktracker fields, ...) among them; the reader's own
 * bookkeeping (`_sourceFile`, ...) left out.
 */
export function todoRecordYaml(todo: Record<string, unknown>): string {
    const extra = todo._extra && typeof todo._extra === 'object' ? todo._extra as Record<string, unknown> : {};
    const record: Record<string, unknown> = {};
    for (const [key, value] of Object.entries({ ...todo, ...extra })) {
        if (key.startsWith('_') || value === undefined) { continue; }
        record[key] = value;
    }
    return YAML.stringify(record, { lineWidth: 0 });
}
