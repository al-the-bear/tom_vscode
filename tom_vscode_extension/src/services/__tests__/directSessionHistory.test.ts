/**
 * Named sessions for the direct API transport (vsctasc2): which history a
 * send reads and writes, chosen by the same session name the Agent SDK path
 * uses (src/services/directSessionHistory.ts).
 *
 *   DH-1 the plan: every session has its own history, the panel's `chat` and the queue's `default`
 *        included (they are only exempt from the transport check); `continue` with a base copies the base's history once; `per-prompt`
 *        reads its base's history (through bases that keep none of their own) and writes nothing, or
 *        starts fresh without a base; `per-iteration` keeps its own folder per iteration key and runs
 *        as per-prompt without one; a cycle is refused
 *   DH-2 the folders: every session's is its own `sessions/<name>/` in the quest's history folder —
 *        `chat` and `default` included, so the panel and the queue never share one
 *   DH-3 the scope: a session reads and writes only its own folder; a fork reads its base's folder
 *        and is marked not to persist; a based session is seeded from its base once — later
 *        changes to the base do not reach it, and the base is never changed; what is seeded is the rolling
 *        tail and the accumulator — the compacted history is the quest's and is never copied
 *   DH-4 the scope key changes with the quest, the folder, persisting and the iteration, so the handler
 *        knows when to load another history
 *   DH-6 per-iteration: a new iteration key empties the session's folder and seeds it from the base
 *        again; the same key keeps it; a per-prompt session without a base loads nothing
 *   DH-7 the iteration marker iteration.json is written atomically (a new inode per iteration, no temporary file)
 *   DH-5 the wiring (the handler and the queue manager import vscode and cannot run under node:test, so
 *        their sources are read): sendMessage chooses the scope from options.sessionKey before seeding,
 *        never for an isolated send; the session's tail and accumulator go through the scope's folder,
 *        no session writes a compacted history of its own, and no quest-keyed accumulator call is left;
 *        a fork's exchange is not saved and not compacted;
 *        the queue item's session is `session`, read from either YAML key and written as `session` (a name,
 *        or the spec a missing session is created from)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import type { SessionRecord } from '../../utils/agentSdkSessions.js';
import { hostSlugOf } from '../../utils/hostSlug.js';

const HOST = hostSlugOf();
import {
    BUILT_IN_SESSIONS,
    hasSessionHistory,
    planDirectHistory,
    resolveHistoryScope,
    sessionHistoryFolder,
} from '../directSessionHistory.js';

const records = (list: SessionRecord[]): ((n: string) => SessionRecord | undefined) => (n) => list.find((r) => r.name === n);

describe('direct-transport session history', () => {
    test('DH-1: the plan', () => {
        assert.deepEqual([...BUILT_IN_SESSIONS], ['chat', 'default@default', 'default'], 'the default run\'s default session, also under an older build\'s name');
        const read = records([
            { name: 'prep', mode: 'continue' },
            { name: 'work', mode: 'continue', basedOn: 'prep' },
            { name: 'todo', mode: 'per-prompt', basedOn: 'prep' },
            { name: 'todo2', mode: 'per-prompt', basedOn: 'todo' },
            { name: 'from-queue', mode: 'continue', basedOn: 'default' },
            { name: 'loop-a', mode: 'per-prompt', basedOn: 'loop-b' },
            { name: 'loop-b', mode: 'per-prompt', basedOn: 'loop-a' },
            { name: 'baseless', mode: 'per-prompt' },
        ]);
        assert.deepEqual(planDirectHistory('default', read), { own: 'default', readFrom: 'default', persist: true });
        assert.deepEqual(planDirectHistory('chat', read), { own: 'chat', readFrom: 'chat', persist: true });
        assert.deepEqual(planDirectHistory('unknown', read), { own: 'unknown', readFrom: 'unknown', persist: true }, 'no file yet: its own history');
        assert.deepEqual(planDirectHistory('prep', read), { own: 'prep', readFrom: 'prep', persist: true });
        assert.deepEqual(planDirectHistory('work', read), { own: 'work', readFrom: 'work', persist: true, seedFrom: 'prep' });
        assert.deepEqual(planDirectHistory('todo', read), { own: 'todo', readFrom: 'prep', persist: false });
        assert.deepEqual(planDirectHistory('todo2', read), { own: 'todo2', readFrom: 'prep', persist: false }, 'a fork of a fork reads the first real history');
        assert.deepEqual(planDirectHistory('from-queue', read), { own: 'from-queue', readFrom: 'from-queue', persist: true, seedFrom: 'default' });
        assert.throws(() => planDirectHistory('loop-a', read), /cycle/);
        assert.deepEqual(planDirectHistory('baseless', read), { own: 'baseless', readFrom: 'baseless', persist: false, fresh: true });
        const iter = records([{ name: 'prep', mode: 'continue' }, { name: 'walk', mode: 'per-iteration', basedOn: 'prep' }, { name: 'solo', mode: 'per-iteration' }]);
        assert.deepEqual(planDirectHistory('walk', iter, 'i/1'), { own: 'walk', readFrom: 'walk', persist: true, seedFrom: 'prep', iterationKey: 'i/1' });
        assert.deepEqual(planDirectHistory('solo', iter, 'i/1'), { own: 'solo', readFrom: 'solo', persist: true, iterationKey: 'i/1' });
        assert.deepEqual(planDirectHistory('walk', iter), { own: 'walk', readFrom: 'prep', persist: false }, 'no iteration key: per prompt');
    });

    test('DH-2: the folders', () => {
        const root = path.join('q', 'history');
        assert.equal(sessionHistoryFolder(root, 'default'), path.join(root, HOST, 'sessions', 'default@default'), 'a bare default is default@default (vscimpb151)');
        assert.equal(sessionHistoryFolder(root, 'chat'), path.join(root, HOST, 'sessions', 'chat'));
        assert.notEqual(sessionHistoryFolder(root, 'chat'), sessionHistoryFolder(root, 'default'), 'the panel and the queue are split');
        assert.equal(sessionHistoryFolder(root, 'p2s3r1'), path.join(root, HOST, 'sessions', 'p2s3r1'));
    });

    test('DH-3: the scope a send reads and writes', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-sessions-'));
        const write = (folder: string, file: string, text: string): void => {
            fs.mkdirSync(folder, { recursive: true });
            fs.writeFileSync(path.join(folder, file), text);
        };
        const session = (name: string, body: Record<string, unknown>): void => write(path.join(root, HOST), `${name}.session.json`, JSON.stringify(body));
        session('prep', { mode: 'continue' });
        session('work', { mode: 'continue', basedOn: 'prep' });
        session('todo', { mode: 'per-prompt', basedOn: 'prep' });
        const prepFolder = path.join(root, HOST, 'sessions', 'prep');
        write(prepFolder, 'compaction_rounds.json', 'prep accumulator');
        write(prepFolder, 'compacted_history.md', 'a session\'s own compacted history');
        write(prepFolder, 'rawTurns.json', '{"rounds":[["prep"]]}');
        const defaultFolder = path.join(root, HOST, 'sessions', 'default@default');
        write(defaultFolder, 'rawTurns.json', '{"rounds":[["queue"]]}');

        const queue = resolveHistoryScope('q1', root, 'default');
        assert.deepEqual([queue.folder, queue.persist], [defaultFolder, true]);
        const chat = resolveHistoryScope('q1', root, 'chat');
        assert.deepEqual([chat.folder, chat.persist], [path.join(root, HOST, 'sessions', 'chat'), true]);
        assert.equal(hasSessionHistory(chat.folder), false, 'the panel does not see the queue\'s history');

        const prep = resolveHistoryScope('q1', root, 'prep');
        assert.deepEqual([prep.folder, prep.persist], [prepFolder, true]);

        const todo = resolveHistoryScope('q1', root, 'todo');
        assert.deepEqual([todo.folder, todo.persist], [prepFolder, false], 'a fork reads its base and writes nothing');

        const workFolder = path.join(root, HOST, 'sessions', 'work');
        assert.equal(hasSessionHistory(workFolder), false);
        const work = resolveHistoryScope('q1', root, 'work');
        assert.deepEqual([work.folder, work.persist], [workFolder, true]);
        assert.equal(fs.readFileSync(path.join(workFolder, 'compaction_rounds.json'), 'utf8'), 'prep accumulator', 'seeded from its base');
        assert.equal(fs.existsSync(path.join(workFolder, 'compacted_history.md')), false, 'the compacted history is the quest\'s: never copied');
        assert.equal(fs.readFileSync(path.join(workFolder, 'rawTurns.json'), 'utf8'), '{"rounds":[["prep"]]}');
        assert.match(work.note ?? '', /started from "prep"/);

        write(prepFolder, 'compaction_rounds.json', 'prep moved on');
        write(workFolder, 'rawTurns.json', '{"rounds":[["work"]]}');
        resolveHistoryScope('q1', root, 'work');
        assert.equal(fs.readFileSync(path.join(workFolder, 'compaction_rounds.json'), 'utf8'), 'prep accumulator', 'seeded once: later base changes do not reach it');
        assert.equal(fs.readFileSync(path.join(workFolder, 'rawTurns.json'), 'utf8'), '{"rounds":[["work"]]}', 'its own history is kept');
        assert.equal(fs.readFileSync(path.join(prepFolder, 'compaction_rounds.json'), 'utf8'), 'prep moved on', 'the base is never written');
        assert.equal(fs.readFileSync(path.join(defaultFolder, 'rawTurns.json'), 'utf8'), '{"rounds":[["queue"]]}', 'the queue\'s history is untouched');
    });

    test('DH-4: the scope key', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-keys-'));
        fs.mkdirSync(path.join(root, HOST), { recursive: true });
        fs.writeFileSync(path.join(root, HOST, 'todo.session.json'), JSON.stringify({ mode: 'per-prompt', basedOn: 'prep' }));
        fs.writeFileSync(path.join(root, HOST, 'prep.session.json'), JSON.stringify({ mode: 'continue' }));
        const key = (quest: string, name: string): string => resolveHistoryScope(quest, root, name).key;
        assert.notEqual(key('q1', 'default'), key('q1', 'chat'), 'the panel and the queue have separate histories');
        assert.notEqual(key('q1', 'default'), key('q2', 'default'), 'another quest: another history');
        assert.notEqual(key('q1', 'prep'), key('q1', 'default'));
        assert.notEqual(key('q1', 'todo'), key('q1', 'prep'), 'the same folder, but a fork does not persist: reloaded from its base each time');
        fs.mkdirSync(path.join(root, HOST), { recursive: true });
        fs.writeFileSync(path.join(root, HOST, 'walk.session.json'), JSON.stringify({ mode: 'per-iteration' }));
        assert.notEqual(resolveHistoryScope('q1', root, 'walk', 'a').key, resolveHistoryScope('q1', root, 'walk', 'b').key, 'another iteration: another history');
    });

    test('DH-6: per-iteration and fresh', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-iter-'));
        const write = (folder: string, file: string, text: string): void => {
            fs.mkdirSync(folder, { recursive: true });
            fs.writeFileSync(path.join(folder, file), text);
        };
        write(path.join(root, HOST), 'prep.session.json', JSON.stringify({ mode: 'continue' }));
        write(path.join(root, HOST), 'walk.session.json', JSON.stringify({ mode: 'per-iteration', basedOn: 'prep' }));
        write(path.join(root, HOST), 'solo.session.json', JSON.stringify({ mode: 'per-prompt' }));
        const prepFolder = path.join(root, HOST, 'sessions', 'prep');
        const walkFolder = path.join(root, HOST, 'sessions', 'walk');
        write(prepFolder, 'rawTurns.json', 'prep');

        const first = resolveHistoryScope('q', root, 'walk', 'it/1');
        assert.deepEqual([first.folder, first.persist], [walkFolder, true]);
        assert.equal(fs.readFileSync(path.join(walkFolder, 'rawTurns.json'), 'utf8'), 'prep', 'seeded from the base');
        write(walkFolder, 'rawTurns.json', 'iteration 1 went on');
        resolveHistoryScope('q', root, 'walk', 'it/1');
        assert.equal(fs.readFileSync(path.join(walkFolder, 'rawTurns.json'), 'utf8'), 'iteration 1 went on', 'the same iteration continues');
        write(walkFolder, 'compaction_rounds.json', 'from iteration 1');
        resolveHistoryScope('q', root, 'walk', 'it/2');
        assert.equal(fs.readFileSync(path.join(walkFolder, 'rawTurns.json'), 'utf8'), 'prep', 'the next iteration starts from the base again');
        assert.equal(fs.existsSync(path.join(walkFolder, 'compaction_rounds.json')), false, 'nothing of the last iteration is left');

        const solo = resolveHistoryScope('q', root, 'solo');
        assert.deepEqual([solo.persist, solo.fresh], [false, true], 'per prompt without a base: no history');
    });

    test('DH-7: the iteration marker is written atomically', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-marker-'));
        fs.mkdirSync(path.join(root, HOST), { recursive: true });
        fs.writeFileSync(path.join(root, HOST, 'walk.session.json'), JSON.stringify({ mode: 'per-iteration' }));
        const folder = path.join(root, HOST, 'sessions', 'walk');
        const marker = path.join(folder, 'iteration.json');
        resolveHistoryScope('q', root, 'walk', 'it/1');
        const ino = fs.statSync(marker).ino;
        resolveHistoryScope('q', root, 'walk', 'it/2');
        assert.equal(JSON.parse(fs.readFileSync(marker, 'utf8')).key, 'it/2');
        assert.notEqual(fs.statSync(marker).ino, ino, 'replaced by a new file, not rewritten in place');
        assert.deepEqual(fs.readdirSync(folder).filter((f) => f.endsWith('.tmp')), [], 'no temporary file left');
    });

    test('DH-5: the wiring', () => {
        const src = (...p: string[]): string => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', ...p), 'utf8');
        const handler = src('handlers', 'anthropic-handler.ts');
        const code = handler.split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
        const select = code.indexOf('await this.selectHistoryScope(quest, options.sessionKey, options.iterationKey);');
        const seed = code.indexOf('this.seedHistoryFromSnapshot(quest);');
        assert.ok(select > 0 && seed > select, 'the scope is chosen before the history is seeded');
        assert.match(code, /if \(!options\.isolated\) \{\s*await this\.selectHistoryScope/, 'an isolated send never changes it');
        assert.doesNotMatch(code, /\b(saveCompactionRounds|loadCompactionRounds|clearCompactionRounds)\(/, 'no quest-keyed accumulator call is left');
        const body = (name: string): string => {
            const start = code.indexOf(`private ${name}(`);
            assert.ok(start > 0, `${name} not found`);
            return code.slice(start, code.indexOf('\n    }\n', start));
        };
        assert.match(body('persistRoundAndReloadUnion'), /this\.scopeFolder\(questId\)/, 'the round goes to the scope\'s folder');
        assert.doesNotMatch(body('persistRoundAndReloadUnion'), /historyFolder\(questId\)/, 'not to the quest\'s folder');
        assert.match(body('seedHistoryFromSnapshot'), /const historyFolder = this\.scopeFolder\(questId\);/, 'the session\'s tail and accumulator from the scope\'s folder');
        assert.match(body('persistRoundAndReloadUnion'), /if \(!this\.persistsHistory\)/, 'a fork saves no round');
        assert.doesNotMatch(code, /persistSessionHistory/, 'a session writes no compacted history of its own');
        assert.match(body('scheduleBackgroundCompactionAndExtraction'), /if \(!this\.persistsHistory\) \{ return; \}/, 'a fork is not compacted');

        const queue = src('managers', 'promptQueueManager.ts');
        assert.doesNotMatch(queue, /\bagentSdkSession\b/, 'the item field is `session`');
        assert.match(queue, /\.\.\.readItemSession\(main\.session \?\? main\['agent-sdk-session'\]\)/, 'read from either key, a name or a spec');
        assert.match(queue, /\.\.\.\(item\.session \? \{ session: item\.sessionCreate \? \{ name: item\.session, \.\.\.item\.sessionCreate \} : item\.session \} : \{\}\)/,
            'written as session: the name, or the spec it is created from');
        assert.doesNotMatch(queue, /'agent-sdk-session': item/, 'never written under the old key');
    });
});
