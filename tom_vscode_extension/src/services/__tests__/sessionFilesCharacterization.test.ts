/**
 * Characterization of the session files as they behave today (idea agentkit_and_om, DP-part-extension-migration-3):
 * services/agentSdkSessionStore.ts, services/directSessionHistory.ts, services/sessionStorage.ts and the file access
 * of services/questHistory.ts, on temporary folders, so their replacement by the TypeScript API's sessions module has
 * something to pass. Their own tests (agentSdkSessionStore SS, directSessionHistory DH, sessionStorage SS,
 * questHistory QH) cover the rules; these tests pin down the files: names, exact texts, which writes are atomic.
 *
 *   SFCH-1 a session file `history/<host>/<name>.session.json` (`default` as `default@default`): JSON with two spaces
 *          and a final newline, no `name`, the keys in the store's order; written atomically (a new inode, no
 *          temporary file); an id saved again writes nothing; an empty file reads as no session
 *   SFCH-2 a reset keeps the definition (the profile's model with a profile, no model without), drops the id and the
 *          iteration; forgetting an id resets every holder; a rename moves the file, the working folder and the
 *          dependents' `basedOn`, and is refused for a missing session, a bad name and a taken one
 *   SFCH-3 the direct-API history: a session's folder is `history/<host>/sessions/<name>/`, it holds a history when
 *          `rawTurns.json` or `compaction_rounds.json` is non-empty; a per-iteration session writes
 *          `iteration.json` (`{"key": …}`, written in place, not atomically), empties its history files on a new key
 *          and copies its base's again; a `continue` session based on another is seeded once, byte for byte
 *   SFCH-4 the storage paths (trail, a category, tool results, the live trail), the sessions with storage (folders
 *          only, sorted), the live trails since a time (newest first), the next tool-result key past the retention
 *          marker, removal of one session's storage
 *   SFCH-5 the quest history's files: the places; the watermark written in place (JSON, two spaces) and read
 *          normalized; the snapshot `history.json` / `history.md` with `<yyyymmdd_hhmmss>.history.*` copies; a reset
 *          deleting the four derived files and keeping the copies; the build lock `{pid, startedAt}` created
 *          exclusively, refused while fresh, taken over when stale; a release removes the file whoever holds it now (an
 *          earlier holder's release removes the lock that was taken over from it)
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    clearSessionId, createSession, forgetSessionId, readSession, renameSession, saveSessionId, sessionFilePath,
} from '../agentSdkSessionStore.js';
import { ITERATION_MARKER_FILE, hasSessionHistory, resolveHistoryScope, sessionHistoryFolder } from '../directSessionHistory.js';
import {
    nextFreeToolResultIndex, readToolResultRetentionMarker, removeSessionStorage, sessionLiveTrailFile, sessionLiveTrailsSince, sessionTrailFolder,
    sessionToolResultsFolder, sessionsWithStorage,
} from '../sessionStorage.js';
import {
    HISTORY_BUILD_LOCK_STALE_MS, acquireHistoryBuildLock, historyBuildLockFile, oldSessionHistoryFolder, questCompactedHistoryFile, questHistoryFolder,
    readHistoryBuildLock, readHistoryWatermark, resetQuestHistory, todoArchiveFile, writeHistoryWatermark, writeQuestHistorySnapshot,
} from '../questHistory.js';
import { hostSlugOf } from '../../utils/hostSlug.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'session-files-ch-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
const HOST = hostSlugOf();

let n = 0;
/** A fresh quest folder and its history folder. */
function quest(): { questFolder: string; history: string } {
    const questFolder = path.join(SANDBOX, `q${++n}`);
    const history = path.join(questFolder, 'history');
    fs.mkdirSync(history, { recursive: true });
    return { questFolder, history };
}
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const readJson = (f: string): Record<string, unknown> => JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, unknown>;

describe('session files (characterization)', () => {
    test('SFCH-1 a session file', () => {
        const { history } = quest();
        assert.equal(createSession(history, 'base', { profile: { id: 'p1', model: 'm1' } }).ok, true);
        assert.equal(createSession(history, 'kid', { basedOn: 'base', mode: 'per-iteration', contributesToTrailAndMemory: false }).ok, true);
        const file = sessionFilePath(history, 'kid');
        assert.equal(file, path.join(history, HOST, 'kid.session.json'));
        assert.equal(sessionFilePath(history, 'default'), path.join(history, HOST, 'default@default.session.json'), 'the legacy name read as default@default');

        const text = fs.readFileSync(file, 'utf8');
        assert.ok(text.endsWith('}\n') && text.includes('\n  "mode"'), 'two spaces and a final newline');
        const kid = readJson(file);
        assert.deepEqual(Object.keys(kid), ['mode', 'basedOn', 'profileId', 'createdAt', 'updatedAt', 'model', 'contributesToTrailAndMemory'], 'no name; the store\'s key order');
        assert.equal(kid.mode, 'per-iteration');
        assert.equal(kid.profileId, 'p1', 'the base\'s profile and model taken');
        assert.equal(kid.model, 'm1');
        assert.match(String(kid.createdAt), ISO);

        const baseFile = sessionFilePath(history, 'base');
        const inode = fs.statSync(baseFile).ino;
        saveSessionId(history, 'base', 'sid-1', 'm2');
        assert.notEqual(fs.statSync(baseFile).ino, inode, 'written atomically: a new file renamed over it');
        assert.deepEqual(fs.readdirSync(path.dirname(baseFile)).sort(), ['base.session.json', 'kid.session.json'], 'no temporary file');
        const base = readJson(baseFile);
        assert.deepEqual(Object.keys(base), ['mode', 'profileId', 'createdAt', 'updatedAt', 'model', 'contributesToTrailAndMemory', 'sessionId'], 'the id appended');
        assert.equal(base.model, 'm2', 'the model the send reported');
        const inode2 = fs.statSync(baseFile).ino;
        saveSessionId(history, 'base', 'sid-1');
        assert.equal(fs.statSync(baseFile).ino, inode2, 'the same id again: nothing written');

        fs.writeFileSync(sessionFilePath(history, 'empty'), '');
        assert.equal(readSession(history, 'empty'), undefined, 'an empty file is no session');
    });

    test('SFCH-2 reset, forget, rename', () => {
        const { history } = quest();
        createSession(history, 'withp', { profile: { id: 'p1', model: 'm1' } });
        createSession(history, 'plain', {});
        createSession(history, 'iter', { mode: 'per-iteration' });
        saveSessionId(history, 'withp', 'sid-a', 'm9');
        saveSessionId(history, 'plain', 'sid-a', 'm9');
        saveSessionId(history, 'iter', 'sid-a', undefined, 'k1');

        clearSessionId(history, 'withp');
        const withp = readJson(sessionFilePath(history, 'withp'));
        assert.equal('sessionId' in withp, false);
        assert.equal(withp.model, 'm9', 'with a profile the model stays');
        assert.deepEqual(forgetSessionId(history, 'sid-a').sort(), ['iter', 'plain'], 'every holder reset, its own id or its iteration\'s');
        const plain = readJson(sessionFilePath(history, 'plain'));
        assert.equal('sessionId' in plain || 'model' in plain, false, 'without a profile the reported model goes too');
        assert.equal('iteration' in readJson(sessionFilePath(history, 'iter')), false);

        createSession(history, 'child', { basedOn: 'plain' });
        const work = path.join(history, HOST, 'sessions', 'plain');
        fs.mkdirSync(work, { recursive: true });
        fs.writeFileSync(path.join(work, 'rawTurns.json'), '[]');
        assert.equal(renameSession(history, 'plain', 'renamed'), true);
        assert.equal(fs.existsSync(sessionFilePath(history, 'plain')), false);
        assert.ok(fs.existsSync(sessionFilePath(history, 'renamed')));
        assert.ok(fs.existsSync(path.join(history, HOST, 'sessions', 'renamed', 'rawTurns.json')), 'the working folder moved');
        assert.equal(readSession(history, 'child')?.basedOn, 'renamed', 'the dependents follow');
        assert.equal(renameSession(history, 'nothing', 'x'), false);
        assert.equal(renameSession(history, 'renamed', 'bad name'), false);
        assert.equal(renameSession(history, 'renamed', 'child'), false, 'a taken name');
    });

    test('SFCH-3 the direct-API history', () => {
        const { history } = quest();
        createSession(history, 'base', {});
        createSession(history, 'iter', { basedOn: 'base', mode: 'per-iteration' });
        createSession(history, 'cont', { basedOn: 'base' });
        const baseFolder = sessionHistoryFolder(history, 'base');
        assert.equal(baseFolder, path.join(history, HOST, 'sessions', 'base'));
        fs.mkdirSync(baseFolder, { recursive: true });
        fs.writeFileSync(path.join(baseFolder, 'rawTurns.json'), '');
        assert.equal(hasSessionHistory(baseFolder), false, 'an empty file is no history');
        fs.writeFileSync(path.join(baseFolder, 'rawTurns.json'), '[{"t":1}]');
        fs.writeFileSync(path.join(baseFolder, 'other.txt'), 'not history');
        assert.equal(hasSessionHistory(baseFolder), true);

        const scope = resolveHistoryScope('q', history, 'iter', 'k1');
        const iterFolder = sessionHistoryFolder(history, 'iter');
        assert.equal(scope.folder, iterFolder);
        assert.equal(fs.readFileSync(path.join(iterFolder, ITERATION_MARKER_FILE), 'utf8'), '{\n  "key": "k1"\n}\n');
        assert.equal(fs.readFileSync(path.join(iterFolder, 'rawTurns.json'), 'utf8'), '[{"t":1}]', 'seeded from the base');
        assert.equal(fs.existsSync(path.join(iterFolder, 'other.txt')), false, 'only the history files are copied');
        assert.match(scope.note ?? '', /starts iteration k1 from "base"'s history/);

        fs.writeFileSync(path.join(iterFolder, 'rawTurns.json'), '[{"t":1},{"t":2}]');
        resolveHistoryScope('q', history, 'iter', 'k1');
        assert.equal(fs.readFileSync(path.join(iterFolder, 'rawTurns.json'), 'utf8'), '[{"t":1},{"t":2}]', 'the same key keeps it');
        fs.writeFileSync(path.join(iterFolder, 'compaction_rounds.json'), '[1]');
        fs.rmSync(path.join(baseFolder, 'rawTurns.json'));
        resolveHistoryScope('q', history, 'iter', 'k2');
        assert.deepEqual(fs.readdirSync(iterFolder), [ITERATION_MARKER_FILE], 'a new key empties the history files (the base has none now)');

        fs.writeFileSync(path.join(baseFolder, 'compaction_rounds.json'), '[42]');
        resolveHistoryScope('q', history, 'cont');
        const contFolder = sessionHistoryFolder(history, 'cont');
        assert.equal(fs.readFileSync(path.join(contFolder, 'compaction_rounds.json'), 'utf8'), '[42]', 'seeded once, byte for byte');
        fs.writeFileSync(path.join(baseFolder, 'compaction_rounds.json'), '[43]');
        resolveHistoryScope('q', history, 'cont');
        assert.equal(fs.readFileSync(path.join(contFolder, 'compaction_rounds.json'), 'utf8'), '[42]', 'not again');
    });

    test('SFCH-4 the storage paths', () => {
        const { history } = quest();
        const root = path.join(history, HOST, 'sessions', 's1');
        assert.equal(sessionTrailFolder(history, 's1'), path.join(root, 'trail'));
        assert.equal(sessionTrailFolder(history, 's1', 'cat'), path.join(root, 'trail', 'cat'));
        assert.equal(sessionToolResultsFolder(history, 's1'), path.join(root, 'trail', 'tool_results'));
        assert.equal(sessionLiveTrailFile(history, 's1'), path.join(root, 'live-trail.md'));

        for (const s of ['zeta', 'alpha', 'mid']) {
            fs.mkdirSync(path.join(history, HOST, 'sessions', s), { recursive: true });
        }
        fs.writeFileSync(path.join(history, HOST, 'sessions', 'a-file'), 'x');
        assert.deepEqual(sessionsWithStorage(history), ['alpha', 'mid', 'zeta'], 'folders only, sorted');

        const at = (s: string, secondsAgo: number): void => {
            const f = sessionLiveTrailFile(history, s);
            fs.writeFileSync(f, '# trail\n');
            const t = Date.now() / 1000 - secondsAgo;
            fs.utimesSync(f, t, t);
        };
        at('alpha', 300); at('mid', 10); at('zeta', 100);
        assert.deepEqual(sessionLiveTrailsSince(history).map((t) => t.session), ['mid', 'zeta', 'alpha'], 'newest first');
        assert.deepEqual(sessionLiveTrailsSince(history, new Date(Date.now() - 200_000)).map((t) => t.session), ['mid', 'zeta']);

        const results = sessionToolResultsFolder(history, 'mid');
        assert.equal(nextFreeToolResultIndex(results), 1, 'no folder yet');
        fs.mkdirSync(results, { recursive: true });
        fs.writeFileSync(path.join(results, 't3.json'), '{}');
        fs.writeFileSync(path.join(results, 't10.json'), '{}');
        assert.equal(nextFreeToolResultIndex(results), 11);
        fs.writeFileSync(path.join(results, '.retention.json'), JSON.stringify({ prunedThrough: 25, prunedAt: 'x', maxAgeDays: 7, maxPerSession: 100 }));
        assert.equal(nextFreeToolResultIndex(results), 26, 'past what retention pruned');
        fs.writeFileSync(path.join(results, '.retention.json'), JSON.stringify({ prunedThrough: 0 }));
        assert.equal(readToolResultRetentionMarker(results), undefined, 'a marker without a positive number is none');

        removeSessionStorage(history, 'mid');
        assert.deepEqual(sessionsWithStorage(history), ['alpha', 'zeta'], 'one session\'s storage, nothing else');
    });

    test('SFCH-5 the quest history\'s files', () => {
        const { questFolder, history } = quest();
        assert.equal(questHistoryFolder(questFolder), history);
        assert.equal(questCompactedHistoryFile(questFolder), path.join(history, 'compacted_history.md'));
        assert.equal(oldSessionHistoryFolder(questFolder, 'chat'), path.join(history, 'sessions', 'chat'));
        assert.equal(todoArchiveFile(questFolder, 'qx'), path.join(questFolder, 'todos-archived.qx.todo.yaml'));

        const wm = { hosts: { h1: '2026-12-30T10:00:00.000Z' }, lastArchivedTodo: { id: 't1', completed: '2026-12-29' }, builtAt: '2026-12-30T11:00:00.000Z' };
        writeHistoryWatermark(questFolder, wm);
        const wmFile = path.join(history, 'history.watermark.json');
        assert.equal(fs.readFileSync(wmFile, 'utf8'), `${JSON.stringify(wm, null, 2)}\n`);
        assert.deepEqual(readHistoryWatermark(questFolder), wm);
        fs.writeFileSync(wmFile, JSON.stringify({ hosts: { h1: 5, h2: 'x' }, lastArchivedTodo: { completed: 'y' }, oldSessionHistoriesDeleted: 'yes' }));
        assert.deepEqual(readHistoryWatermark(questFolder), { hosts: { h2: 'x' }, lastArchivedTodo: null, builtAt: '' }, 'normalized');
        fs.writeFileSync(wmFile, '{');
        assert.equal(readHistoryWatermark(questFolder), undefined);

        const built = { hosts: { h1: '2026-12-30T10:00:00.000Z' }, lastArchivedTodo: null, builtAt: '2026-12-30T11:22:33.000Z' };
        writeQuestHistorySnapshot(questFolder, 'qx', [], built, true);
        assert.deepEqual(readJson(path.join(history, 'history.json')), { messages: { compactedSummary: '' }, savedAt: built.builtAt, watermark: built });
        const md = fs.readFileSync(path.join(history, 'history.md'), 'utf8');
        assert.ok(md.startsWith('# Quest history — `qx`\n\n_Covers h1 up to 2026-12-30T10:00:00.000Z._\n'), md);
        assert.equal(fs.readFileSync(path.join(history, '20261230_112233.history.json'), 'utf8'), fs.readFileSync(path.join(history, 'history.json'), 'utf8'));
        assert.ok(fs.existsSync(path.join(history, '20261230_112233.history.md')));

        fs.writeFileSync(path.join(history, 'compacted_history.md'), 'x');
        writeHistoryWatermark(questFolder, wm);
        assert.deepEqual(resetQuestHistory(questFolder).map((f) => path.basename(f)).sort(),
            ['compacted_history.md', 'history.json', 'history.md', 'history.watermark.json']);
        assert.ok(fs.existsSync(path.join(history, '20261230_112233.history.json')), 'the copies stay');

        const lockFile = historyBuildLockFile(questFolder, 'h1');
        assert.equal(lockFile, path.join(history, '.build.h1.lock'));
        const lock = acquireHistoryBuildLock(questFolder, 'h1')!;
        const held = readHistoryBuildLock(lockFile)!;
        assert.equal(held.pid, process.pid);
        assert.match(String(held.startedAt), ISO);
        assert.equal(acquireHistoryBuildLock(questFolder, 'h1'), undefined, 'refused while fresh');
        assert.ok(acquireHistoryBuildLock(questFolder, 'h2'), 'another host\'s lock is its own');
        const stale = (Date.now() - HISTORY_BUILD_LOCK_STALE_MS - 1000) / 1000;
        fs.utimesSync(lockFile, stale, stale);
        const taken = acquireHistoryBuildLock(questFolder, 'h1');
        assert.ok(taken, 'a stale lock is taken over');
        lock.release();
        assert.equal(fs.existsSync(lockFile), false, 'the first holder\'s release removes the lock the second took over: no token check');
        taken!.release();
    });
});
