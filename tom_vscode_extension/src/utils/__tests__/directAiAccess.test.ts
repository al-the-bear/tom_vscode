/**
 * No direct access to `_ai` files the object model covers outside the TypeScript API (idea agentkit_and_om,
 * DP-part-extension-migration-1). The scan (`_directAiAccess.ts`) finds every source file of `src/` that reads or
 * writes such a file itself; the allow-list (`directAiAccess.allowlist`) holds today's accesses, each with the API
 * module that replaces it, and the permanent exceptions (the format migrations, the extension's local state).
 *
 *   DAA-1 every access the scan finds is on the allow-list: a new one goes through the API (or, for local state, is
 *         a permanent exception with its reason)
 *   DAA-2 every "→" line is still found: a line whose access is gone is deleted, so the list only shrinks
 *   DAA-3 the list is well formed: three fields, a known concept, a note that is "→ <the concept's API module>" or
 *         "permanent: <reason>", "*" only on a permanent line, no line twice, every file exists
 *   DAA-4 the "→" lines never grow past the count the list started with (MAX_TO_REPLACE)
 *   DAA-5 the scan: file I/O plus a path marker, a path module or a store counts; a marker in a comment, a marker
 *         without file I/O, and file I/O without a marker do not
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { AI_CONCEPTS, conceptsAccessed, parseAllowList, scanDirectAccess, STORE_MODULES } from './_directAiAccess.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(EXT_ROOT, 'src');
const ALLOW_LIST = path.join(SRC, 'utils', '__tests__', 'directAiAccess.allowlist');

/**
 * The "→" lines the list started with (02c_agkit1, 2026-12-29). Lower it whenever lines are deleted; never raise it.
 */
const MAX_TO_REPLACE = 114;

const allow = parseAllowList(fs.readFileSync(ALLOW_LIST, 'utf8'));
const conceptIds = new Set(AI_CONCEPTS.map((c) => c.id));
const replacementOf = new Map(AI_CONCEPTS.map((c) => [c.id, c.replacement]));

describe('direct _ai access outside the API', () => {
    const found = scanDirectAccess(SRC);

    test('DAA-1 every access the scan finds is on the allow-list', () => {
        const listed = new Set(allow.entries.map((e) => `${e.file}|${e.concept}`));
        const permanentFiles = new Set(allow.entries.filter((e) => e.permanent && e.concept === '*').map((e) => e.file));
        const unlisted = found.filter((key) => !listed.has(key) && !permanentFiles.has(key.split('|')[0]));
        assert.equal(unlisted.length, 0,
            `${unlisted.length} direct access(es) to _ai files the model covers, not on the allow-list — go through the ` +
            `TypeScript API instead (a machine-local file the model does not cover: a "permanent:" line with its reason):\n  ` +
            unlisted.sort().join('\n  '));
    });

    test('DAA-2 every "→" line is still found', () => {
        const foundSet = new Set(found);
        const stale = allow.entries.filter((e) => !e.permanent && !foundSet.has(`${e.file}|${e.concept}`));
        assert.equal(stale.length, 0,
            `${stale.length} allow-list line(s) whose access is gone — delete them (and lower MAX_TO_REPLACE):\n  ` +
            stale.map((e) => `line ${e.line}: ${e.file} | ${e.concept}`).join('\n  '));
    });

    test('DAA-3 the allow-list is well formed', () => {
        const problems = [...allow.errors];
        const seen = new Set<string>();
        for (const e of allow.entries) {
            const key = `${e.file}|${e.concept}`;
            if (seen.has(key)) { problems.push(`line ${e.line}: ${key} twice`); }
            seen.add(key);
            if (!fs.existsSync(path.join(EXT_ROOT, e.file))) { problems.push(`line ${e.line}: ${e.file} does not exist`); }
            if (e.concept === '*') {
                if (!e.permanent) { problems.push(`line ${e.line}: "*" only on a permanent line`); }
            } else if (!conceptIds.has(e.concept)) {
                problems.push(`line ${e.line}: unknown concept ${e.concept}`);
            }
            if (e.permanent) {
                if (e.note.slice('permanent:'.length).trim().length === 0) { problems.push(`line ${e.line}: a permanent line names its reason`); }
            } else if (e.note !== `→ ${replacementOf.get(e.concept)}`) {
                problems.push(`line ${e.line}: the note is "→ ${replacementOf.get(e.concept)}" or "permanent: <reason>", not "${e.note}"`);
            }
        }
        assert.deepEqual(problems, []);
    });

    test('DAA-4 the "→" lines never grow', () => {
        const toReplace = allow.entries.filter((e) => !e.permanent).length;
        assert.ok(toReplace <= MAX_TO_REPLACE,
            `${toReplace} "→" lines, more than the ${MAX_TO_REPLACE} the list allows: the list only shrinks`);
    });
});

describe('the direct-access scan', () => {
    test('DAA-5 file I/O plus a path marker, a path module or a store counts', () => {
        assert.deepEqual(conceptsAccessed("fs.readFileSync(path.join(dir, `todos.${q}.todo.yaml`), 'utf8');"), ['todos']);
        assert.deepEqual(conceptsAccessed("writeFileAtomic(path.join(folder, 'config', `extension_config.${q}.yaml`), t);"), ['questConfig']);
        assert.deepEqual(conceptsAccessed("import { questMemoryFolder } from '../services/questMemoryFiles';\nfs.readdirSync(questMemoryFolder(r, q));"), ['memory']);
        assert.deepEqual(conceptsAccessed('const x = 1;', Object.keys(STORE_MODULES)[0]), [STORE_MODULES[Object.keys(STORE_MODULES)[0]]]);
        // A marker in a comment, a marker without I/O, I/O without a marker: none.
        assert.deepEqual(conceptsAccessed("// reads todos.x.todo.yaml\nfs.readFileSync(p, 'utf8');"), []);
        assert.deepEqual(conceptsAccessed("const name = `todos.${q}.todo.yaml`;"), []);
        assert.deepEqual(conceptsAccessed("fs.writeFileSync(path.join(os.tmpdir(), 'x.json'), '{}');"), []);
    });
});
