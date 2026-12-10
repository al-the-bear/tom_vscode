/**
 * The todo resolver (utils/todoResolver.ts) against the example list it shares with tom_todo_model's
 * `TomTodoResolver`: `tom_ai/modules/tom_todo_model/test/fixtures/resolver_examples.yaml`.
 *
 *   RV-1 every resolve case: the record, the chain, the finding codes
 *   RV-2 every members case: the members depth first, the finding codes
 *   RV-3 every releases case: the derived release membership
 *   RV-4 the rules across todos: the codes over all quests
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';

import { allMembers, memoryTodoSource, TodoResolver, todoRef } from '../todoResolver.js';

const EXAMPLES = join(__dirname, '..', '..', '..', '..', '..', 'modules', 'tom_todo_model', 'test', 'fixtures', 'resolver_examples.yaml');
const missing = existsSync(EXAMPLES) ? false : `the shared example list is not in this checkout: ${EXAMPLES}`;

interface Examples {
    quests: Record<string, Record<string, unknown[]>>;
    resolve: Array<{ quest: string; id: string; record: string | null; chain: string[]; findings: string[] }>;
    members: Array<{ quest: string; id: string; all: string[]; findings: string[] }>;
    releases: Array<{ quest: string; id: string; releases: string[] }>;
    check: string[];
}

function load(): { ex: Examples; resolver: TodoResolver } {
    const ex = parse(readFileSync(EXAMPLES, 'utf-8')) as Examples;
    const files = Object.fromEntries(Object.entries(ex.quests).map(([quest, byName]) =>
        [quest, Object.fromEntries(Object.entries(byName).map(([name, todos]) => [name, stringify({ todos })]))]));
    return { ex, resolver: new TodoResolver(memoryTodoSource(files)) };
}

describe('the todo resolver against the shared examples', () => {
    test('TR2-1: every resolve case', { skip: missing }, () => {
        const { ex, resolver } = load();
        for (const c of ex.resolve) {
            const res = resolver.resolve(c.quest, c.id);
            const what = `${c.quest}/${c.id}`;
            assert.equal(res.record ? todoRef(res.record) : null, c.record, what);
            assert.deepEqual(res.chain, c.chain, what);
            assert.deepEqual(res.findings.map((f) => f.code), c.findings, what);
        }
    });

    test('TR2-2: every members case', { skip: missing }, () => {
        const { ex, resolver } = load();
        for (const c of ex.members) {
            const tree = resolver.members(c.quest, c.id);
            const all = allMembers(tree.root).flatMap((m) => (m.resolution.record ? [todoRef(m.resolution.record)] : []));
            assert.deepEqual(all, c.all, `${c.quest}/${c.id}`);
            assert.deepEqual(tree.findings.map((f) => f.code), c.findings, `${c.quest}/${c.id}`);
        }
    });

    test('TR2-3: every releases case', { skip: missing }, () => {
        const { ex, resolver } = load();
        for (const c of ex.releases) {
            assert.deepEqual(resolver.releasesOf(c.quest, c.id).map(todoRef), c.releases, `${c.quest}/${c.id}`);
        }
    });

    test('TR2-4: the rules across todos', { skip: missing }, () => {
        const { ex, resolver } = load();
        assert.deepEqual([...new Set(resolver.check().map((f) => f.code))].sort(), ex.check);
    });
});
