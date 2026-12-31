/**
 * Every write to a todo document is followed by a check that it landed.
 *
 * "Do all the mutators verify their writes?" was answered by reading
 * `questTodoManager.ts`, and it was answered wrong twice: one count said three
 * of four mutators verified; measured, it was two of nine write sites. Nothing
 * enumerated the sites, so each reader counted afresh. This guard is the
 * enumeration.
 *
 * WHAT IT DOES (WS-*), over `questTodoManager.ts` and `todoFileWrites.ts` (the
 * extension's todo writes on tom_aiom_ts_api, idea agentkit_and_om 04c_agkit1:
 * the raw writes are now the API's `commitTodoText` and its moves), by
 * walking the TypeScript AST (so comments and strings cannot fake a site):
 *
 *   WS-1  Finds the WRITER FUNCTIONS: functions that write a file passed in as
 *         a parameter and leave the check to their caller (`commitTodoFile`,
 *         `removeTodoEntry`, `editTodosInFile`). They are derived,
 *         not listed, so a new wrapper around `fs.writeFileSync` is picked up
 *         by itself. A function that writes a parameter path AND verifies it
 *         (`moveTodosOrThrow`) is not a writer: its own write is a site.
 *   WS-2  Lists every WRITE SITE: a call to a writer function, or a raw file
 *         write outside one. The list must equal the CENSUS below exactly. A
 *         new write therefore fails here until somebody names it and decides
 *         whether it is verified or exempt; the census cannot drift silently.
 *   WS-3  Every write site that is not exempt is followed, later in the same
 *         function, by a verifier call (`assertTodoPersisted`,
 *         `assertTodoFieldsPersisted`, `assertMoveComplete`) whose arguments
 *         include the written file's expression. Matching on the file matters:
 *         a function writing two files must not count a check of the second
 *         for the first (WS-7).
 *   WS-4  Every exemption names a real site and gives a reason, so the list
 *         cannot outlive what it excuses.
 *   WS-5  Not vacuous: the walk must find the known site
 *         `updateTodoJson → commitTodoFile(filePath)` and at least as many sites as
 *         the census holds. A scanner that finds nothing would otherwise
 *         report everything verified.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';

// out/managers/__tests__ -> project root is three levels up.
const ROOT = join(__dirname, '..', '..', '..');
const FILES = ['src/managers/questTodoManager.ts', 'src/utils/todoFileWrites.ts'];

/** Calls that confirm a write by re-reading the file. */
const VERIFIERS = new Set(['assertTodoPersisted', 'assertTodoFieldsPersisted', 'assertMoveComplete']);

/**
 * Raw file writes (the callee's last name): the fs writes, and tom_aiom_ts_api's — `commitTodoText` (an atomic write,
 * read back, `blocking` kept in step) and its moves (imported as `api…`).
 */
const RAW_WRITES = /^(writeFileSync|appendFileSync|writeFile|appendFile|commitTodoText|apiArchiveTodos|apiDeleteTodos|apiArchiveAllCompleted|apiDeleteAllCancelled|apiRestoreTodos)$/;

/** The API's writes take the context first: their written file is the second argument. */
function pathArgument(call: ts.CallExpression): ts.Expression | undefined {
    return call.arguments[/^(commitTodoText|api[A-Z])/.test(calleeName(call)) ? 1 : 0];
}

/**
 * The census: every write site, as `<file>: <function> → <callee>(<path>)`.
 * Adding a write means adding it here, and so deciding what verifies it.
 */
const CENSUS = [
    'questTodoManager.ts: checkAndSetTodo → commitTodoFile(filePath)',
    'questTodoManager.ts: createTodoJson → commitTodoFile(filePath)',
    'questTodoManager.ts: createTodoJsonInFile → commitTodoFile(filePath)',
    'questTodoManager.ts: createTodoJsonInFile → ensureTodoFile(filePath)',
    'questTodoManager.ts: deleteTodo → removeTodoEntry(filePath)',
    'questTodoManager.ts: moveTodoJson → removeTodoEntry(filePath)',
    'questTodoManager.ts: moveTodoToDestination → removeTodoEntry(sourcePath)',
    'questTodoManager.ts: placeTodoInGroup → commitTodoFile(filePath)',
    'questTodoManager.ts: renameQuestTodo → commitTodoFile(source)',
    'questTodoManager.ts: renameQuestTodo → commitTodoFile(source)',
    'questTodoManager.ts: renameQuestTodo → commitTodoFile(target)',
    'questTodoManager.ts: retargetPointers → editTodosInFile(file)',
    'questTodoManager.ts: rewriteLinkEntries → editTodosInFile(file)',
    'questTodoManager.ts: rewriteTodoReferences → editTodosInFile(file)',
    'questTodoManager.ts: updateTodoJson → commitTodoFile(filePath)',
    'questTodoManager.ts: updateTodoJsonInFile → commitTodoFile(filePath)',
];

/**
 * Write sites with nothing to verify, and why. None: `ensureTodoFile`, which creates an empty todo file, is a writer
 * function now (its caller `createTodoInFile` verifies the todo it writes into the file).
 */
const EXEMPT = new Map<string, string>([]);

/**
 * The writer functions. The moves of todoFileWrites.ts check themselves (`settleMove` → `assertMoveComplete`, after
 * the API's own read-back) and `writeTodoFileText` is the whole-file write of the writers outside these files (the
 * format migrations, the cleanup, the fill-in): the API reads the text back before it answers.
 */
const EXPECTED_WRITERS = [
    'questTodoManager.ts: commitTodoFile',
    'questTodoManager.ts: editTodosInFile',
    'questTodoManager.ts: ensureTodoFile',
    'questTodoManager.ts: removeTodoEntry',
    'todoFileWrites.ts: archiveAllCompleted',
    'todoFileWrites.ts: archiveTodos',
    'todoFileWrites.ts: deleteAllCancelled',
    'todoFileWrites.ts: deleteTodos',
    'todoFileWrites.ts: restoreTodos',
    'todoFileWrites.ts: writeTodoFileText',
];

interface Site {
    key: string;
    fn: ts.FunctionLikeDeclaration;
    call: ts.CallExpression;
    pathText: string;
}

interface Scan {
    writers: string[];
    sites: Site[];
    source: Map<string, ts.SourceFile>;
}

function calleeName(call: ts.CallExpression): string {
    const e = call.expression;
    if (ts.isIdentifier(e)) { return e.text; }
    if (ts.isPropertyAccessExpression(e)) { return e.name.text; }
    return '';
}

function calleeText(call: ts.CallExpression, sf: ts.SourceFile): string {
    return call.expression.getText(sf);
}

function enclosingFunction(node: ts.Node): ts.FunctionLikeDeclaration | undefined {
    for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
        if (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) { return n; }
    }
    return undefined;
}

function functionName(fn: ts.FunctionLikeDeclaration): string {
    return fn.name && ts.isIdentifier(fn.name) ? fn.name.text : '<anonymous>';
}

function eachCall(node: ts.Node, visit: (c: ts.CallExpression) => void): void {
    if (ts.isCallExpression(node)) { visit(node); }
    ts.forEachChild(node, (child) => eachCall(child, visit));
}

function scan(sources: Map<string, string>): Scan {
    const parsed = new Map<string, ts.SourceFile>();
    for (const [name, text] of sources) {
        parsed.set(name, ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true));
    }

    // WS-1: writer functions — a raw write (or a call to a writer function) whose path argument is a parameter,
    // with no verification of that path inside the function itself; repeated until no new writer turns up, so a
    // helper over a writer (`removeTodoEntry` over `commitTodoFile`) is a writer too.
    const writerNames = new Set<string>();
    const writers: string[] = [];
    for (let grew = true; grew;) {
        grew = false;
        for (const [name, sf] of parsed) {
            eachCall(sf, (call) => {
                if (!RAW_WRITES.test(calleeName(call)) && !writerNames.has(calleeName(call))) { return; }
                const fn = enclosingFunction(call);
                const arg = pathArgument(call);
                if (!fn || !arg || !ts.isIdentifier(arg)) { return; }
                const params = fn.parameters.map((p) => p.name.getText(sf));
                const selfVerified = isVerified({ key: '', fn, call, pathText: arg.text }, sf);
                if (params.includes(arg.text) && !selfVerified && !writerNames.has(functionName(fn))) {
                    writerNames.add(functionName(fn));
                    writers.push(`${name}: ${functionName(fn)}`);
                    grew = true;
                }
            });
        }
    }

    // WS-2: write sites — calls to writer functions, raw writes outside them.
    const sites: Site[] = [];
    for (const [name, sf] of parsed) {
        eachCall(sf, (call) => {
            const callee = calleeName(call);
            const isRaw = RAW_WRITES.test(callee);
            if (!isRaw && !writerNames.has(callee)) { return; }
            const fn = enclosingFunction(call);
            if (!fn) { return; }
            if (writerNames.has(functionName(fn))) { return; } // the writer's own write
            const pathText = pathArgument(call)?.getText(sf) ?? '';
            sites.push({
                key: `${name}: ${functionName(fn)} → ${calleeText(call, sf)}(${pathText})`,
                fn,
                call,
                pathText,
            });
        });
    }
    return { writers: writers.sort(), sites, source: parsed };
}

/** WS-3: is the site followed in its function by a verifier naming its file? */
function isVerified(site: Site, sf: ts.SourceFile): boolean {
    let verified = false;
    eachCall(site.fn, (call) => {
        if (verified || !VERIFIERS.has(calleeName(call))) { return; }
        if (call.getStart(sf) <= site.call.getEnd()) { return; }
        verified = call.arguments.some((a) => a.getText(sf) === site.pathText);
    });
    return verified;
}

function readSources(): Map<string, string> {
    const out = new Map<string, string>();
    for (const rel of FILES) {
        out.set(rel.split('/').pop()!, readFileSync(join(ROOT, rel), 'utf-8'));
    }
    return out;
}

function unverified(result: Scan): string[] {
    return result.sites
        .filter((s) => !EXEMPT.has(s.key))
        .filter((s) => !isVerified(s, result.source.get(s.key.split(':')[0])!))
        .map((s) => s.key);
}

describe('todo write sites are enumerated and verified (WS-*)', () => {
    const result = scan(readSources());
    const keys = result.sites.map((s) => s.key).sort();

    test('WS-5: the walk is not vacuous', () => {
        assert.ok(
            keys.includes('questTodoManager.ts: updateTodoJson → commitTodoFile(filePath)'),
            'the known site updateTodoJson → commitTodoFile(filePath) was not found; the scanner is broken',
        );
        assert.ok(keys.length >= CENSUS.length, `found only ${keys.length} write sites`);
    });

    test('WS-1: the writer functions are derived from the code', () => {
        assert.deepEqual(result.writers, EXPECTED_WRITERS);
    });

    test('WS-2: the write sites match the census exactly', () => {
        assert.deepEqual(
            keys,
            [...CENSUS].sort(),
            'a todo-document write was added, removed or renamed. Update CENSUS in this file, '
            + 'and follow the new write with assertTodoPersisted / assertTodoFieldsPersisted / '
            + 'assertMoveComplete on the same file (or add an EXEMPT entry with the reason).',
        );
    });

    test('WS-3: every non-exempt write is followed by a verifier on the same file', () => {
        assert.deepEqual(
            unverified(result),
            [],
            'these writes are never re-read to confirm they landed. Add an assert…Persisted call '
            + 'on the same file after the write, in the same function.',
        );
    });

    test('WS-4: every exemption names a census site and gives a reason', () => {
        for (const [key, reason] of EXEMPT) {
            assert.ok(CENSUS.includes(key), `exemption for a site that does not exist: ${key}`);
            assert.ok(reason.trim().length > 20, `exemption without a real reason: ${key}`);
        }
    });

    test('WS-6: the guard fails when a verification is removed', () => {
        // Proof that WS-3 can fail: delete the first assertTodoPersisted after
        // updateTodo's write and scan the edited source.
        const sources = readSources();
        const text = sources.get('questTodoManager.ts')!;
        const marker = "assertTodoPersisted(filePath, todoId, 'present', 'updateTodo');";
        const markerFields = "assertTodoFieldsPersisted(filePath, todoId, applied, 'updateTodo');";
        assert.ok(text.includes(marker) && text.includes(markerFields), 'updateTodo verification calls not found');
        sources.set('questTodoManager.ts', text.replace(marker, '').replace(markerFields, ''));
        assert.deepEqual(unverified(scan(sources)), ['questTodoManager.ts: updateTodoJson → commitTodoFile(filePath)']);
    });

    test('WS-7: a check of one file does not count for another', () => {
        // A function writing two files and checking only the second must be
        // reported for the first. No production function writes two todo
        // files directly any more (a move writes its target through
        // createTodo), so the case is added to the scanned source.
        const sources = readSources();
        const text = sources.get('questTodoManager.ts')!;
        sources.set('questTodoManager.ts', `${text}
function twoFileWriter(dir: string, text: string, todoId: string): void {
    // Files of its own (no parameter), so the scanner sees sites here, not a writer function.
    const firstFile = path.join(dir, 'a.todo.yaml');
    const secondFile = path.join(dir, 'b.todo.yaml');
    commitTodoFile(firstFile, null, text);
    commitTodoFile(secondFile, null, text);
    assertTodoPersisted(secondFile, todoId, 'present', 'twoFileWriter');
}
`);
        assert.deepEqual(unverified(scan(sources)), ['questTodoManager.ts: twoFileWriter → commitTodoFile(firstFile)']);
    });
});
