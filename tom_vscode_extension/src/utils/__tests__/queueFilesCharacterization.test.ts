/* eslint-disable @typescript-eslint/naming-convention -- the queue files' YAML keys (kebab-case) */
/**
 * Characterization of the queue's files as they behave today (idea agentkit_and_om, DP-part-extension-migration-3):
 * storage/queueFileStorage.ts (the entry files and the settings file in `_ai/queue/`) and utils/questInbox.ts (the
 * inbox files and their claim), on temporary folders, so their replacement by the TypeScript API's queue module has
 * something to pass. questInbox.test.ts (QB) covers the inbox's rules and its conversion; the entry files had no test
 * of their own (the queue manager's tests and queueEntrySchema.test.ts reach them indirectly).
 *
 *   QFCH-1 entry names: `<host>_<workspace>_<yymmdd_hhmmss>[-<token>]_<quest>.<type>.entry.queue.yaml`, local time,
 *          every part sanitized (lower case, other characters as `_`), quest `default` and type `prompt` by default;
 *          the entry id is the name without the suffix
 *   QFCH-2 an entry written: the `$schema` line, the document as YAML, `meta.updated` set on every write and
 *          `meta.created` only when missing; a given file name used as it is; the folder created
 *   QFCH-3 entries read: only `meta` + `prompt-queue` documents; the listing takes only this host's and workspace's
 *          `.entry.queue.yaml` files, by name; deleted by id (exact name, else a scan); found by stem or `meta.id`;
 *          the sent entries trimmed to the newest 50
 *   QFCH-4 the settings file `queue-settings.yaml`: absent or a scalar reads as none, a list is read back as it is; a write merges the
 *          top-level keys over what is there (a nested map replaced as a whole); the reload prompt per scope with the
 *          workspace's as the quests' fallback; the folder from `tomAi.queueFolder` (absolute or workspace-relative)
 *   QFCH-5 the inbox file: its exact text (kebab-case keys in a fixed order, unset fields left out), written through a
 *          dot-named temporary file renamed into place; the listing per host and workspace skips claimed, rejected and
 *          temporary files
 *   QFCH-6 the claim: renamed to `<inbox file>.claimed-<claimant>` (sanitized), touched so a re-claimed stale file is
 *          fresh, a claim of a claim keeps one mark; a file gone answers none; real processes claiming one file at the
 *          same moment: exactly one wins, every time
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const WS = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-files-ch-')));
installVscodeStub({ workspaceFolders: [WS] });
after(() => fs.rmSync(WS, { recursive: true, force: true }));

import {
    countEntryFiles, deleteEntry, entryIdFromFileName, findEntryById, generateEntryFileName, getQueueFolder, getQueueReloadAfterReloadSetting,
    readAllEntries, readEntry, readQueueSettings, setQueueReloadAfterReloadSetting, trimSentEntries, writeEntry, writeQueueSettings,
    type QueueFileYaml,
} from '../../storage/queueFileStorage.js';
import {
    claimInboxFile, inboxFileName, listInboxFiles, serializeInboxItem, unclaimedName, writeInboxFile, type InboxItem,
} from '../questInbox.js';

const QUEUE = path.join(WS, '_ai', 'queue');
const HOST = os.hostname().trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'unknown';
const PREFIX = `${HOST}_default_`;
const T = new Date(2026, 11, 30, 9, 8, 7);

/** An entry document as the queue writes one. */
const entry = (id: string, status = 'pending', extra: Record<string, unknown> = {}): QueueFileYaml => ({
    meta: { id, status, ...extra } as never,
    'prompt-queue': [{ id: `${id}-p`, text: `Prompt ${id}` } as never],
});

describe('queue entry files (characterization)', () => {
    test('QFCH-1 entry names', () => {
        assert.equal(getQueueFolder(), QUEUE);
        assert.equal(generateEntryFileName('My Quest', 'Timed!', T), `${PREFIX}261230_090807_my_quest.timed_.entry.queue.yaml`);
        assert.equal(generateEntryFileName(undefined, undefined, T, 'AB.c'), `${PREFIX}261230_090807-ab_c_default.prompt.entry.queue.yaml`);
        assert.equal(entryIdFromFileName(`${PREFIX}261230_090807_q.prompt.entry.queue.yaml`), `${PREFIX}261230_090807_q.prompt`);
        assert.equal(entryIdFromFileName('other.yaml'), 'other.yaml');
    });

    test('QFCH-2 an entry written', () => {
        assert.equal(fs.existsSync(QUEUE), false);
        const name = generateEntryFileName('q', 'prompt', T, 'one');
        const id = entryIdFromFileName(name);
        const doc = entry('one');
        const file = writeEntry(id, doc)!;
        assert.equal(file, path.join(QUEUE, name), 'the folder created, `<id>.entry.queue.yaml`');
        const text = fs.readFileSync(file, 'utf8');
        assert.equal(text.split('\n')[0], '# yaml-language-server: $schema=../../_ai/schemas/yaml/queue-entry.schema.json');
        const written = parseYaml(text) as QueueFileYaml & { meta: Record<string, string> };
        assert.ok(!Number.isNaN(Date.parse(String(written.meta.updated))));
        assert.equal(written.meta.created, written.meta.updated, 'created on the first write');
        assert.deepEqual(written['prompt-queue'], [{ id: 'one-p', text: 'Prompt one' }]);

        const again = writeEntry(id, { ...doc, meta: { ...doc.meta, created: '2026-01-01T00:00:00.000Z' } as never })!;
        const reread = parseYaml(fs.readFileSync(again, 'utf8')) as { meta: Record<string, string> };
        assert.equal(reread.meta.created, '2026-01-01T00:00:00.000Z', 'a created time kept');
        assert.notEqual(reread.meta.updated, reread.meta.created, 'updated on every write');

        const named = writeEntry('ignored', entry('named'), 'given-name.entry.queue.yaml')!;
        assert.equal(path.basename(named), 'given-name.entry.queue.yaml', 'a given file name used as it is');
        fs.unlinkSync(named);
    });

    test('QFCH-3 entries read', () => {
        // Another host's and workspace's files, other suffixes, an old-format file: not listed or not read.
        fs.writeFileSync(path.join(QUEUE, `otherhost_default_261230_090807_q.prompt.entry.queue.yaml`), 'meta: {id: x}\nprompt-queue: []\n');
        fs.writeFileSync(path.join(QUEUE, `${HOST}_otherws_261230_090807_q.prompt.entry.queue.yaml`), 'meta: {id: x}\nprompt-queue: []\n');
        fs.writeFileSync(path.join(QUEUE, `${PREFIX}261230_090807_q.prompt.inbox.queue.yaml`), 'text: x\n');
        const old = path.join(QUEUE, `${PREFIX}261230_090806_q.prompt.entry.queue.yaml`);
        fs.writeFileSync(old, 'items:\n  - text: old format\n');
        assert.equal(readEntry(old), undefined, 'not meta + prompt-queue');
        writeEntry(entryIdFromFileName(generateEntryFileName('q', 'prompt', T, 'two')), entry('two'));

        assert.equal(countEntryFiles(), 3, 'this host\'s and workspace\'s entry files: the old one included');
        assert.deepEqual(readAllEntries().map((e) => e.doc.meta.id), ['one', 'two'], 'by name; the old-format file not read');
        assert.equal(findEntryById('two')?.entryId, entryIdFromFileName(generateEntryFileName('q', 'prompt', T, 'two')), 'by meta.id');
        const stem = entryIdFromFileName(generateEntryFileName('q', 'prompt', T, 'one'));
        assert.equal(findEntryById(stem)?.doc.meta.id, 'one', 'by stem');
        assert.equal(deleteEntry(stem), true);
        assert.equal(deleteEntry(stem), false);
        assert.equal(deleteEntry('nothing'), false);
        fs.unlinkSync(old);

        // Trimming: the sent and chat-sent entries beyond the newest 50 go, oldest name first.
        for (let i = 0; i < 53; i++) {
            const status = i % 2 ? 'sent' : 'chat-sent';
            writeEntry(entryIdFromFileName(generateEntryFileName('q', 'prompt', new Date(2026, 11, 30, 10, 0, i), 's')), entry(`s${i}`, status));
        }
        trimSentEntries();
        const left = readAllEntries().map((e) => String(e.doc.meta.id));
        assert.equal(left.filter((id) => id.startsWith('s')).length, 50);
        assert.ok(!left.includes('s0') && !left.includes('s2') && left.includes('s3'), 'the oldest three went');
        assert.ok(left.includes('two'), 'a pending entry stays');
    });

    test('QFCH-4 the settings file', () => {
        const settingsFile = path.join(QUEUE, 'queue-settings.yaml');
        assert.equal(readQueueSettings(), undefined, 'absent');
        fs.writeFileSync(settingsFile, 'just text\n');
        assert.equal(readQueueSettings(), undefined, 'a scalar');
        fs.writeFileSync(settingsFile, '- a list\n');
        assert.deepEqual(readQueueSettings(), ['a list'], 'a list is read back as it is (the check lets arrays through)');
        fs.unlinkSync(settingsFile);

        assert.equal(writeQueueSettings({ 'auto-send-enabled': true, runs: { r1: { autoSend: true }, r2: { autoSend: false } } }), true);
        assert.equal(writeQueueSettings({ 'walk-continuations': 3, runs: { r3: { autoSend: true } } }), true);
        assert.deepEqual(readQueueSettings(), { 'auto-send-enabled': true, 'walk-continuations': 3, runs: { r3: { autoSend: true } } },
            'top-level keys merged over the file; the nested runs map replaced as a whole');
        assert.deepEqual(parseYaml(fs.readFileSync(settingsFile, 'utf8')), readQueueSettings());

        const withWs = setQueueReloadAfterReloadSetting({}, undefined, { enabled: true, prompt: 'Go on' });
        assert.deepEqual(withWs['reload-prompt-by-scope'], { __workspace__: { enabled: true, prompt: 'Go on' } });
        assert.deepEqual(getQueueReloadAfterReloadSetting(withWs, 'q1'), { enabled: true, prompt: 'Go on' }, 'a quest falls back to the workspace');
        const withQuest = setQueueReloadAfterReloadSetting(withWs, 'q1', { enabled: false });
        assert.deepEqual(getQueueReloadAfterReloadSetting(withQuest, 'q1'), { enabled: false, prompt: '' });
        assert.deepEqual(getQueueReloadAfterReloadSetting({}, 'q1'), {});

        installVscodeStub({ workspaceFolders: [WS], configuration: { tomAi: { queueFolder: 'custom/queue' } } });
        assert.equal(getQueueFolder(), path.join(WS, 'custom', 'queue'), 'workspace-relative');
        installVscodeStub({ workspaceFolders: [WS], configuration: { tomAi: { queueFolder: path.join(WS, 'abs') } } });
        assert.equal(getQueueFolder(), path.join(WS, 'abs'), 'absolute');
        installVscodeStub({ workspaceFolders: [WS], configuration: { tomAi: { queueFolder: '' } } });
        assert.equal(getQueueFolder(), QUEUE);
    });
});

describe('queue inbox files (characterization)', () => {
    const INBOX = path.join(WS, 'inbox');
    const item: InboxItem = {
        text: 'Do it.\nNow.',
        from: { quest: 'qa', run: 'r1', windowId: 'w1', host: 'h', sentAt: '2026-12-30T09:00:00.000Z' },
        run: 'r2', doneNotificationPrompt: 'Done: ${itemOutcome}', pauseAfter: true, position: 'next', session: 'default',
    };

    test('QFCH-5 the inbox file', () => {
        assert.equal(serializeInboxItem(item), [
            'inbox: 1',
            'from:',
            '  quest: qa',
            '  run: r1',
            '  window-id: w1',
            '  host: h',
            '  sent-at: 2026-12-30T09:00:00.000Z',
            'text: |-',
            '  Do it.',
            '  Now.',
            'run: r2',
            'done-notification-prompt: "Done: ${itemOutcome}"',
            'pause-after: true',
            'position: next',
            'session: default',
            '',
        ].join('\n'));

        const name = inboxFileName('My.Host', 'My WS', T, 'Tok.1');
        assert.equal(name, 'my_host_my_ws_261230_090807-tok_1.inbox.queue.yaml');
        const target = writeInboxFile(INBOX, name, item);
        assert.equal(target, path.join(INBOX, name));
        assert.deepEqual(fs.readdirSync(INBOX), [name], 'the dot-named temporary file renamed away');

        fs.writeFileSync(path.join(INBOX, `.${name}.tmp`), 'x');
        fs.writeFileSync(path.join(INBOX, `${name}.claimed-w2`), 'x');
        fs.writeFileSync(path.join(INBOX, `${name}.rejected`), 'x');
        fs.writeFileSync(path.join(INBOX, 'other_host_my_ws_261230_090807-t.inbox.queue.yaml'), 'x');
        assert.deepEqual(listInboxFiles(INBOX, 'My.Host', 'My WS'), [name], 'only the unclaimed files of this host and workspace');
        for (const f of fs.readdirSync(INBOX)) { if (f !== name) { fs.unlinkSync(path.join(INBOX, f)); } }
    });

    test('QFCH-6 the claim', async () => {
        const name = inboxFileName('h', 'ws', T, 'claim');
        writeInboxFile(INBOX, name, item);
        const old = Date.now() / 1000 - 3600;
        fs.utimesSync(path.join(INBOX, name), old, old);
        const claimed = claimInboxFile(INBOX, name, 'Window 1')!;
        assert.equal(path.basename(claimed), `${name}.claimed-window_1`);
        assert.ok(Date.now() - fs.statSync(claimed).mtimeMs < 60_000, 'touched: fresh again');
        const reclaimed = claimInboxFile(INBOX, path.basename(claimed), 'w2')!;
        assert.equal(path.basename(reclaimed), `${name}.claimed-w2`, 'one mark');
        assert.equal(unclaimedName(path.basename(reclaimed)), name);
        assert.equal(claimInboxFile(INBOX, name, 'w3'), undefined, 'gone');

        // Real processes at the same moment.
        const moduleFile = path.join(__dirname, '..', 'questInbox.js');
        for (let round = 0; round < 5; round++) {
            const raceName = inboxFileName('h', 'ws', T, `race${round}`);
            writeInboxFile(INBOX, raceName, item);
            const startAt = Date.now() + 400;
            const script = `const q=require(${JSON.stringify(moduleFile)});while(Date.now()<${startAt}){}` +
                `process.stdout.write(String(q.claimInboxFile(${JSON.stringify(INBOX)},${JSON.stringify(raceName)},process.argv[1])??''))`;
            const results = await Promise.all([1, 2, 3, 4].map((i) => new Promise<string>((resolve, reject) => {
                const child = spawn(process.execPath, ['-e', script, `w${i}`]);
                let out = '';
                child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
                child.on('error', reject);
                child.on('close', () => resolve(out));
            })));
            const winners = results.filter((r) => r !== '');
            assert.equal(winners.length, 1, `round ${round}: exactly one claim wins (${JSON.stringify(results)})`);
            assert.deepEqual(fs.readdirSync(INBOX).filter((f) => f.startsWith(raceName)), [path.basename(winners[0])]);
        }
    });
});
