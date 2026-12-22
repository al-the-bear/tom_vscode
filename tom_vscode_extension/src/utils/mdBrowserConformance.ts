/**
 * The host conformance suite of the MD Browser page (04c_woneb1; doc/md_browser_page_protocol.md § 8): one set of
 * fixture documents and cases (`conformance/md_browser/`) every host of the page is held to — the extension's
 * (markdownBrowser-handler.ts) and a second host's (Webwork's `tom_md_browser`).
 *
 * A case names a fixture document, the messages that put the host into its state (`steps`, the version handshake by
 * default), the page message under test (`send`), and what must follow: the answers the host posts to the page, in
 * order or not, and the file the message leaves behind. The runner is host-neutral: a host is driven through
 * {@link ConformanceHost}, and the answers are compared by {@link matches}, a partial match with placeholders, so a
 * host may add fields and use its own names for documents.
 *
 * vscode-free and file-system-only (the fixtures are copied into a sandbox per case, so a case never sees another's
 * writes).
 */

import * as fs from 'fs';
import * as path from 'path';

/** How long a case waits for its expected answers, in ms. */
export const DEFAULT_WAIT_MS = 20_000;

/** A page → host or host → page message. */
export type ProtocolMessage = Record<string, unknown> & { type: string };

/** What a case expects of the file it acted on (or of another file, by `path`). */
export interface ExpectedFile {
    /** Fixture-relative path; default the case's document. */
    path?: string;
    /** Fixture-relative path of the file it must equal byte for byte (`conformance/md_browser/expected/`). */
    equals?: string;
    /** The file must be as the fixture left it. */
    unchanged?: boolean;
    /** The file must (true) or must not (false) exist. */
    exists?: boolean;
}

/** One conformance case. */
export interface ConformanceCase {
    /** A stable id, e.g. `editing.applyEdit.ok`. */
    id: string;
    /** The page message under test: the `type` of `send`. */
    message: string;
    /** The capability the message belongs to (`core` for none). */
    capability: string;
    /** What the case checks, in a sentence. */
    title: string;
    /** The fixture document the host shows, fixture-relative (`documents/small.md`). */
    document: string;
    /** Messages sent before the probe; default `[webviewReady]` with the protocol version. */
    steps?: ProtocolMessage[];
    /** Host setup a case needs beyond messages: an open ask on the document, the file dialog's answer. */
    setup?: {
        /** An ask open on the document (the host's ask with these buttons). */
        openAsk?: { buttons: Array<{ id: string; label: string }> };
        /** What the host's file dialog answers: a fixture file (`${file:…}`), or null for a cancelled dialog. */
        dialog?: string | null;
        /** An assist (Grill me / Explain in detail) running on the document. */
        assistRun?: { label: string; questionId: string };
        /** The document opened at an item: the host reveals it once the page shows it (`revealItem`). */
        reveal?: Record<string, unknown>;
    };
    /** The page message under test. */
    send: ProtocolMessage;
    /** How long the runner keeps collecting answers until the expected ones are all there; default {@link DEFAULT_WAIT_MS}. */
    waitMs?: number;
    /** What must follow. */
    expect: {
        /** The answers the host posts after `send` (a subset: other messages may come between). */
        answers?: Array<Record<string, unknown>>;
        /** `answers` must come in this order. Default false. */
        ordered?: boolean;
        /** The host posts nothing to the page after `send`. */
        noAnswer?: boolean;
        /** Messages of these types must not follow. */
        notAnswers?: string[];
        file?: ExpectedFile;
    };
}

/** The fixture set: the cases and where the documents are. */
export interface ConformanceSuite {
    /** The folder holding `cases.json`, `documents/` and `expected/`. */
    root: string;
    protocolVersion: number;
    cases: ConformanceCase[];
}

/** How a host is driven; each host implements it once (doc/md_browser_page_protocol.md § 8). */
export interface ConformanceHost {
    /** Show `file` (an absolute path in the case's sandbox) in a fresh page, before any message. */
    open(file: string, setup: ConformanceCase['setup']): Promise<void>;
    /** Deliver a page → host message as the page posts it. */
    send(message: ProtocolMessage): Promise<void>;
    /** The host → page messages posted since the last call, once the host has gone quiet. */
    takeAnswers(): Promise<ProtocolMessage[]>;
    /** The host's name for a document (`filePath` in the protocol) given its absolute path. */
    nameOf(file: string): string;
    /** Close the page and release what the case opened. */
    close(): Promise<void>;
}

export interface CaseResult {
    id: string;
    ok: boolean;
    problems: string[];
}

/** Read `cases.json` of a fixture folder. */
export function loadConformanceSuite(root: string): ConformanceSuite {
    const raw = JSON.parse(fs.readFileSync(path.join(root, 'cases.json'), 'utf8')) as { protocolVersion: number; cases: ConformanceCase[] };
    return { root, protocolVersion: raw.protocolVersion, cases: raw.cases };
}

/** Copy the fixture documents into `sandbox/documents` (afresh), so a case starts from the fixtures. */
export function prepareSandbox(suite: ConformanceSuite, sandbox: string): void {
    const target = path.join(sandbox, 'documents');
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(path.join(suite.root, 'documents'), target, { recursive: true });
}

/**
 * Whether `actual` holds `expected`: objects partially (every expected key, deeply), arrays element by element,
 * scalars equal. Placeholders in `expected`: `"$any"` (present, any value), `{"$type": "array" | "object" | "string" |
 * "number" | "boolean" | "null"}`, `{"$contains": "text"}` (a string containing it), `{"$nonEmpty": true}` (a
 * non-empty string or array), and in strings `${doc}` / `${file:<fixture-relative path>}`, already substituted by
 * {@link substitute}.
 */
export function matches(actual: unknown, expected: unknown): boolean {
    if (expected === '$any') { return actual !== undefined; }
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
        const e = expected as Record<string, unknown>;
        if ('$type' in e) { return typeOf(actual) === e.$type; }
        if ('$contains' in e) { return typeof actual === 'string' && actual.includes(String(e.$contains)); }
        if ('$nonEmpty' in e) { return (typeof actual === 'string' || Array.isArray(actual)) && actual.length > 0; }
        if (!actual || typeof actual !== 'object' || Array.isArray(actual)) { return false; }
        const a = actual as Record<string, unknown>;
        return Object.keys(e).every((k) => matches(a[k], e[k]));
    }
    if (Array.isArray(expected)) {
        return Array.isArray(actual) && actual.length === expected.length && expected.every((x, i) => matches(actual[i], x));
    }
    return actual === expected;
}

function typeOf(v: unknown): string {
    if (v === null) { return 'null'; }
    if (Array.isArray(v)) { return 'array'; }
    return typeof v;
}

/** `${doc}` → the host's name of the case's document; `${file:<path>}` → the host's name of a fixture file. */
export function substitute<T>(value: T, docName: string, nameOfFixture: (rel: string) => string): T {
    const walk = (v: unknown): unknown => {
        if (typeof v === 'string') {
            if (v === '${doc}') { return docName; }
            const m = /^\$\{file:(.+)\}$/.exec(v);
            if (m) { return nameOfFixture(m[1]); }
            return v.split('${doc}').join(docName);
        }
        if (Array.isArray(v)) { return v.map(walk); }
        if (v && typeof v === 'object') { return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])); }
        return v;
    };
    return walk(value) as T;
}

/**
 * `${step:<type>.<dot path>}` → the value at that path of the last message of that type the steps were answered with
 * (e.g. `${step:askBar.bar.requestId}`, the id a host gave the open ask's bar).
 */
export function fromSteps<T>(value: T, stepAnswers: ProtocolMessage[]): T {
    const walk = (v: unknown): unknown => {
        if (typeof v === 'string') {
            const m = /^\$\{step:([^.}]+)\.([^}]+)\}$/.exec(v);
            if (!m) { return v; }
            const msg = [...stepAnswers].reverse().find((a) => a.type === m[1]);
            return m[2].split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), msg);
        }
        if (Array.isArray(v)) { return v.map(walk); }
        if (v && typeof v === 'object') { return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])); }
        return v;
    };
    return walk(value) as T;
}

/** The answers in order or as a subset: each expected answer matched by a distinct actual one. */
export function answersMatch(actual: ProtocolMessage[], expected: Array<Record<string, unknown>>, ordered: boolean): string[] {
    const problems: string[] = [];
    let from = 0;
    const used = new Set<number>();
    for (const want of expected) {
        let found = -1;
        for (let i = ordered ? from : 0; i < actual.length; i++) {
            if (used.has(i)) { continue; }
            if (matches(actual[i], want)) { found = i; break; }
        }
        if (found < 0) {
            problems.push(`no answer matches ${JSON.stringify(want)}${ordered ? ' (in order)' : ''}; got ${actual.map((m) => m.type).join(', ') || 'nothing'}`);
            continue;
        }
        used.add(found);
        from = found + 1;
    }
    return problems;
}

/** Run one case against a host in `sandbox`. */
export async function runConformanceCase(host: ConformanceHost, suite: ConformanceSuite, c: ConformanceCase, sandbox: string): Promise<CaseResult> {
    prepareSandbox(suite, sandbox);
    const abs = (rel: string): string => path.join(sandbox, rel);
    const docFile = abs(c.document);
    const docName = host.nameOf(docFile);
    const sub = <T>(v: T): T => substitute(v, docName, (rel) => host.nameOf(abs(rel)));
    const problems: string[] = [];
    try {
        await host.open(docFile, sub(c.setup ?? {}));
        const steps = c.steps ?? [{ type: 'webviewReady', protocolVersion: suite.protocolVersion }];
        for (const s of steps) { await host.send(sub(s)); }
        const stepAnswers = await host.takeAnswers();
        await host.send(fromSteps(sub(c.send), stepAnswers));
        const answers = await host.takeAnswers();
        // An answer a host computes in the background (the SOM comments of a large document) may come after a quiet
        // spell: keep collecting until every expected answer is there, or the case's time is up.
        const wanted = c.expect.answers ? sub(c.expect.answers) : [];
        const deadline = Date.now() + (c.waitMs ?? DEFAULT_WAIT_MS);
        while (wanted.length && answersMatch(answers, wanted, c.expect.ordered === true).length && Date.now() < deadline) {
            answers.push(...await host.takeAnswers());
        }
        if (c.expect.noAnswer && answers.length) { problems.push(`expected no answer; got ${answers.map((m) => m.type).join(', ')}`); }
        if (c.expect.answers) { problems.push(...answersMatch(answers, sub(c.expect.answers), c.expect.ordered === true)); }
        for (const t of c.expect.notAnswers ?? []) {
            if (answers.some((m) => m.type === t)) { problems.push(`the answer ${t} must not follow`); }
        }
        problems.push(...checkFile(suite, sandbox, c));
    } catch (e) {
        problems.push(`the case threw: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
        await host.close();
    }
    return { id: c.id, ok: problems.length === 0, problems };
}

function checkFile(suite: ConformanceSuite, sandbox: string, c: ConformanceCase): string[] {
    const f = c.expect.file;
    if (!f) { return []; }
    const rel = f.path ?? c.document;
    const actual = path.join(sandbox, rel);
    const exists = fs.existsSync(actual);
    if (f.exists !== undefined && exists !== f.exists) { return [`${rel} should ${f.exists ? '' : 'not '}exist`]; }
    if (f.unchanged) {
        const fixture = path.join(suite.root, rel);
        if (!exists || fs.readFileSync(actual, 'utf8') !== fs.readFileSync(fixture, 'utf8')) { return [`${rel} should be unchanged`]; }
    }
    if (f.equals) {
        const want = fs.readFileSync(path.join(suite.root, f.equals), 'utf8');
        if (!exists) { return [`${rel} is missing; expected ${f.equals}`]; }
        const got = fs.readFileSync(actual, 'utf8');
        if (got !== want) { return [`${rel} differs from ${f.equals}:\n--- expected\n${want}\n--- actual\n${got}`]; }
    }
    return [];
}

/** Run every case; answers the results in the cases' order. */
export async function runConformance(host: ConformanceHost, suite: ConformanceSuite, sandbox: string): Promise<CaseResult[]> {
    const results: CaseResult[] = [];
    for (const c of suite.cases) { results.push(await runConformanceCase(host, suite, c, sandbox)); }
    return results;
}

/** The protocol messages no case covers: every page → host message must be sent by a case, every host → page one expected. */
export function uncoveredMessages(suite: ConformanceSuite, pageMessages: readonly string[], hostMessages: readonly string[]): { page: string[]; host: string[] } {
    const sent = new Set(suite.cases.map((c) => c.send.type));
    const answered = new Set(suite.cases.flatMap((c) => (c.expect.answers ?? []).map((a) => String(a.type))));
    return { page: pageMessages.filter((m) => !sent.has(m)), host: hostMessages.filter((m) => !answered.has(m)) };
}
