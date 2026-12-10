/**
 * The resource notation (utils/todoResource.ts) against the example list it shares with tom_todo_model's
 * `TomTodoResource`: `tom_ai/modules/tom_todo_model/test/fixtures/resource_examples.yaml`.
 *
 *   RN-1 every parse example: the normal form and its parts, or the refusal code
 *   RN-2 every remote example
 *   RN-3 every overlap example, both ways round
 *   RN-4 the normal form reads back as itself
 *   RN-5 the warnings: older and refused forms
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

import {
    formatTodoResource, normaliseTodoResource, parseTodoResource, TodoResource, TodoResourceError, todoResourceFromRemote,
    todoResourcesOverlap, todoResourceWarnings, tryParseTodoResource,
} from '../todoResource.js';

const EXAMPLES = join(__dirname, '..', '..', '..', '..', '..', 'modules', 'tom_todo_model', 'test', 'fixtures', 'resource_examples.yaml');
const missing = existsSync(EXAMPLES) ? false : `the shared example list is not in this checkout: ${EXAMPLES}`;

type Example = Record<string, string | number | boolean | undefined>;
const examples = (): { parse: Example[]; remotes: Example[]; overlap: Example[] } => parse(readFileSync(EXAMPLES, 'utf-8'));

function part(r: TodoResource, key: string): unknown {
    switch (key) {
        case 'legacy': return r.legacy !== undefined;
        case 'normal': return formatTodoResource(r);
        case 'type': case 'server': case 'port': case 'owner': case 'repository': case 'branch': case 'path':
        case 'tag': case 'asset': case 'name': return r[key];
        default: throw new Error(`unknown example key ${key}`);
    }
}

function refusedWith(code: unknown, what: string): (e: unknown) => boolean {
    return (e) => {
        assert.ok(e instanceof TodoResourceError, what);
        assert.equal(e.code, code, what);
        return true;
    };
}

describe('the resource notation', () => {
    test('TODORESO-1: every parse example', { skip: missing }, () => {
        for (const e of examples().parse) {
            const input = String(e.input ?? '');
            if (e.error !== undefined) {
                assert.throws(() => parseTodoResource(input), refusedWith(e.error, input));
                continue;
            }
            const r = parseTodoResource(input);
            for (const key of Object.keys(e).filter((k) => k !== 'input')) {
                assert.deepEqual(part(r, key), e[key], `${input}: ${key}`);
            }
        }
    });

    test('TODORESO-2: every remote example', { skip: missing }, () => {
        for (const e of examples().remotes) {
            const read = (): TodoResource => todoResourceFromRemote(String(e.remote), e.branch as string | undefined, e.path as string | undefined);
            if (e.error !== undefined) {
                assert.throws(read, refusedWith(e.error, String(e.remote)));
            } else {
                assert.equal(formatTodoResource(read()), e.normal, String(e.remote));
            }
        }
    });

    test('TODORESO-3: every overlap example, both ways round', { skip: missing }, () => {
        for (const e of examples().overlap) {
            const a = parseTodoResource(String(e.a));
            const b = parseTodoResource(String(e.b));
            assert.equal(todoResourcesOverlap(a, b), e.overlap, `${e.a} / ${e.b}`);
            assert.equal(todoResourcesOverlap(b, a), e.overlap, `${e.b} / ${e.a}`);
        }
    });

    test('TODORESO-4: the normal form reads back as itself', { skip: missing }, () => {
        for (const e of examples().parse) {
            if (e.error !== undefined) { continue; }
            const normal = normaliseTodoResource(String(e.input));
            const again = parseTodoResource(normal);
            assert.equal(formatTodoResource(again), normal);
            assert.equal(again.legacy, undefined);
        }
        assert.equal(tryParseTodoResource('tom_core'), undefined);
    });

    test('TODORESO-5: warnings for older and refused forms', () => {
        const warnings = todoResourceWarnings(['git://github.com/o/r#lib/', 'al-the-bear/tom_modules#tom_todo_model/**', 'tom_core']);
        assert.equal(warnings.length, 2);
        assert.match(warnings[0], /write "git:\/\/github\.com\/al-the-bear\/tom_modules#tom_todo_model\/"/);
        assert.match(warnings[1], /short form/);
    });
});
