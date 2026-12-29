/**
 * Characterization of the configuration lock protocol as it behaves today (idea agentkit_and_om,
 * DP-part-extension-migration-3): utils/lockedConfigWrite.ts and the quest layer's file access in
 * utils/questConfigLayer.ts, called directly on temporary folders, so their replacement by the TypeScript API's
 * quest-configuration module has something to pass. tomAiConfigurationConcurrent.test.ts (CW) covers the protocol
 * through TomAiConfiguration with real concurrent processes, questConfigLayer.test.ts (QL) the quest layer's merge;
 * these tests pin down each step of the protocol on its own.
 *
 *   CLK-1 the lock: `<real file>.lock`, created exclusively, holding pid, host, time and a token, present while
 *         `apply` runs and removed afterwards; release removes it only while the token is still the caller's
 *   CLK-2 a lock older than the stale time (default 5 s) is taken over; a fresh one is waited for and, past
 *         `maxWaitMs`, fails naming its holder, nothing written and the holder's lock left in place
 *   CLK-3 re-read under the lock: `apply` gets what the file holds when the lock is had (a hand edit of another
 *         key in between kept), and only the caller's change is applied
 *   CLK-4 the write: atomic (a new file renamed over the old: another inode, no temporary file left, the
 *         permission bits kept); a change that leaves the text as it was writes nothing (`written: false`); a
 *         missing file is created with its folder
 *   CLK-5 a symbolic link: the file it points to is written and locked (`<real file>.lock`), the link stays a link
 *   CLK-6 a file that does not parse: read once more, then refused — nothing written, the lock released;
 *         readConfigFileOnce: missing, empty (`{}`), unreadable
 *   CLK-7 two writers in sequence: different keys both kept; the same key: the last one wins
 *   CLK-8 the quest layer: the two files' names, the overlay of a quest file (`config:` with the older top-level
 *         `compaction` below it, the workspace-only keys left out), the compaction section migrated on a write
 *         (what `config:` sets wins, other sections kept) and in place, an unreadable quest file read as such
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import {
    CONFIG_LOCK_STALE_MS, acquireConfigLock, configLockPath, readConfigFileOnce, updateConfigFileLocked, type ConfigFileFormat,
} from '../lockedConfigWrite.js';
import {
    LEGACY_COMPACTION_SECTION, QUEST_CONFIG_SECTION, isWorkspaceOnlyKey, migrateLegacyCompaction, migrateQuestFileCompaction, questLayerFiles,
    questOverlayOf, readQuestFile, updateQuestFile,
} from '../questConfigLayer.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'config-lock-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

const JSON_FORMAT: ConfigFileFormat = {
    parse: (raw) => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined; } catch { return undefined; } },
    stringify: (content) => `${JSON.stringify(content, null, 2)}\n`,
};

let n = 0;
/** A fresh file path in the sandbox, written with `content` unless it is undefined. */
function file(content?: Record<string, unknown> | string): string {
    const p = path.join(SANDBOX, `cfg${++n}`, 'tom_vscode_extension.json');
    fs.mkdirSync(path.dirname(p), { recursive: true });
    if (content !== undefined) { fs.writeFileSync(p, typeof content === 'string' ? content : JSON_FORMAT.stringify(content)); }
    return p;
}
const readJson = (p: string): unknown => JSON.parse(fs.readFileSync(p, 'utf8'));
/** A lock file as another writer leaves it, `ageMs` old. */
function foreignLock(realFile: string, ageMs: number): string {
    const lock = configLockPath(realFile);
    fs.writeFileSync(lock, JSON.stringify({ pid: 999999, host: 'otherhost', at: '2026-12-30T00:00:00.000Z', token: 'theirs' }));
    const t = (Date.now() - ageMs) / 1000;
    fs.utimesSync(lock, t, t);
    return lock;
}

describe('the configuration lock protocol (characterization)', () => {
    test('CLK-1 the lock', () => {
        const p = file({ a: 1 });
        const lock = configLockPath(p);
        assert.equal(lock, `${p}.lock`);
        let seen: Record<string, unknown> | undefined;
        updateConfigFileLocked(p, (c) => { seen = JSON.parse(fs.readFileSync(lock, 'utf8')) as Record<string, unknown>; return { ...c, b: 2 }; }, JSON_FORMAT);
        assert.ok(seen, 'the lock is there while apply runs');
        assert.deepEqual(Object.keys(seen!).sort(), ['at', 'host', 'pid', 'token']);
        assert.equal(seen!.pid, process.pid);
        assert.equal(seen!.host, os.hostname());
        assert.ok(!Number.isNaN(Date.parse(String(seen!.at))));
        assert.match(String(seen!.token), new RegExp(`^${process.pid}-\\d+-\\d+$`));
        assert.equal(fs.existsSync(lock), false, 'removed afterwards');

        // Exclusive: a second acquire meets the first one's lock.
        const release = acquireConfigLock(p);
        assert.throws(() => acquireConfigLock(p, { maxWaitMs: 50 }), /the lock .* is held by pid \d+ on /);
        // Release removes it only while it is still this caller's.
        fs.writeFileSync(lock, JSON.stringify({ pid: 1, host: 'h', at: 'x', token: 'someone-else' }));
        release();
        assert.equal(fs.existsSync(lock), true, 'another\'s lock is left');
        fs.unlinkSync(lock);
    });

    test('CLK-2 a stale lock taken over, a fresh one waited for', () => {
        assert.equal(CONFIG_LOCK_STALE_MS, 5000);
        const p = file({ a: 1 });
        const lock = foreignLock(p, 6000);
        const r = updateConfigFileLocked(p, (c) => ({ ...c, b: 2 }), JSON_FORMAT);
        assert.equal(r.written, true);
        assert.deepEqual(readJson(p), { a: 1, b: 2 });
        assert.equal(fs.existsSync(lock), false, 'taken over and released');

        foreignLock(p, 300);
        assert.equal(updateConfigFileLocked(p, (c) => ({ ...c, c: 3 }), JSON_FORMAT, { staleMs: 100 }).written, true, 'the stale time is an option');

        foreignLock(p, 0);
        const before = fs.readFileSync(p, 'utf8');
        const started = Date.now();
        assert.throws(() => updateConfigFileLocked(p, (c) => ({ ...c, d: 4 }), JSON_FORMAT, { maxWaitMs: 200 }),
            new RegExp(`^Error: the lock ${lock.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is held by pid 999999 on otherhost since 2026-12-30T00:00:00.000Z$`));
        assert.ok(Date.now() - started >= 200, 'it waited');
        assert.equal(fs.readFileSync(p, 'utf8'), before, 'nothing written');
        assert.equal(fs.existsSync(lock), true, 'the holder\'s lock left in place');
        fs.unlinkSync(lock);
    });

    test('CLK-3 re-read under the lock', () => {
        const p = file({ a: 1, shared: { x: 1 } });
        const myView = readConfigFileOnce(p, JSON_FORMAT).content!;
        fs.writeFileSync(p, JSON_FORMAT.stringify({ ...myView, handEdit: true }));
        const r = updateConfigFileLocked(p, (current) => {
            assert.deepEqual(current, { a: 1, shared: { x: 1 }, handEdit: true }, 'apply gets the file as it is now');
            return { ...current, a: 2 };
        }, JSON_FORMAT);
        assert.deepEqual(r.content, { a: 2, shared: { x: 1 }, handEdit: true });
        assert.deepEqual(readJson(p), { a: 2, shared: { x: 1 }, handEdit: true }, 'the hand edit kept, only the caller\'s change applied');
    });

    test('CLK-4 the write', () => {
        const p = file({ a: 1 });
        fs.chmodSync(p, 0o600);
        const inode = fs.statSync(p).ino;
        assert.equal(updateConfigFileLocked(p, (c) => ({ ...c, a: 2 }), JSON_FORMAT).written, true);
        assert.notEqual(fs.statSync(p).ino, inode, 'a new file renamed over the old one');
        assert.equal(fs.statSync(p).mode & 0o777, 0o600, 'the permission bits kept');
        assert.deepEqual(fs.readdirSync(path.dirname(p)).sort(), ['tom_vscode_extension.json'], 'no temporary file, no lock left');

        const unchangedInode = fs.statSync(p).ino;
        const same = updateConfigFileLocked(p, (c) => ({ ...c }), JSON_FORMAT);
        assert.deepEqual(same, { realPath: p, content: { a: 2 }, written: false });
        assert.equal(fs.statSync(p).ino, unchangedInode, 'nothing written');

        const fresh = path.join(SANDBOX, 'new', 'deep', 'tom_vscode_extension.json');
        const r = updateConfigFileLocked(fresh, (c) => { assert.deepEqual(c, {}); return { made: true }; }, JSON_FORMAT);
        assert.equal(r.written, true);
        assert.equal(fs.readFileSync(fresh, 'utf8'), '{\n  "made": true\n}\n', 'created with its folder');
    });

    test('CLK-5 a symbolic link', () => {
        const real = file({ a: 1 });
        const link = path.join(SANDBOX, 'linkdir', 'tom_vscode_extension.json');
        fs.mkdirSync(path.dirname(link), { recursive: true });
        fs.symlinkSync(real, link);
        let locks: { real: boolean; link: boolean } | undefined;
        const r = updateConfigFileLocked(link, (c) => {
            locks = { real: fs.existsSync(configLockPath(real)), link: fs.existsSync(`${link}.lock`) };
            return { ...c, viaLink: true };
        }, JSON_FORMAT);
        assert.equal(r.realPath, real);
        assert.deepEqual(locks, { real: true, link: false }, 'locked at the real path');
        assert.ok(fs.lstatSync(link).isSymbolicLink(), 'the link stays a link');
        assert.deepEqual(readJson(real), { a: 1, viaLink: true });
    });

    test('CLK-6 a file that does not parse', () => {
        const p = file('{ "a": 1,');
        const started = Date.now();
        assert.throws(() => updateConfigFileLocked(p, (c) => ({ ...c, b: 2 }), JSON_FORMAT, { parseRetryMs: 60 }), /the file does not parse; fix it first, then save again/);
        assert.ok(Date.now() - started >= 60, 'read once more after the retry time');
        assert.equal(fs.readFileSync(p, 'utf8'), '{ "a": 1,', 'nothing written');
        assert.equal(fs.existsSync(configLockPath(p)), false, 'the lock released');

        assert.deepEqual(readConfigFileOnce(path.join(SANDBOX, 'missing.json'), JSON_FORMAT), { exists: false });
        assert.deepEqual(readConfigFileOnce(file('  \n'), JSON_FORMAT), { exists: true, content: {} });
        assert.deepEqual(readConfigFileOnce(p, JSON_FORMAT, 0), { exists: true });
    });

    test('CLK-7 two writers in sequence', () => {
        const p = file({ keep: 1 });
        updateConfigFileLocked(p, (c) => ({ ...c, first: 'a' }), JSON_FORMAT);
        updateConfigFileLocked(p, (c) => ({ ...c, second: 'b' }), JSON_FORMAT);
        assert.deepEqual(readJson(p), { keep: 1, first: 'a', second: 'b' });
        updateConfigFileLocked(p, (c) => ({ ...c, first: 'x' }), JSON_FORMAT);
        updateConfigFileLocked(p, (c) => ({ ...c, first: 'y' }), JSON_FORMAT);
        assert.equal((readJson(p) as Record<string, unknown>).first, 'y', 'the last one wins');
    });

    test('CLK-8 the quest layer', () => {
        const folder = path.join(SANDBOX, '_ai', 'quests', 'qcl');
        const files = questLayerFiles(folder, 'myhost', 'qcl');
        assert.deepEqual(files, {
            quest: path.join(folder, 'config', 'extension_config.qcl.yaml'),
            host: path.join(folder, 'config', 'extension_config.myhost.qcl.yaml'),
        });

        const doc = {
            [QUEST_CONFIG_SECTION]: { compaction: { threshold: 9 }, other: 1 },
            [LEGACY_COMPACTION_SECTION]: { threshold: 5, keepRecent: 3, compactionModel: 'm' },
            telegram: { on: true },
        };
        assert.deepEqual(questOverlayOf(doc), { compaction: { threshold: 9, keepRecent: 3 }, other: 1 },
            'config: wins over the older section; the workspace-only compaction model left out; subsystem sections are no keys');
        assert.deepEqual(questOverlayOf('no mapping'), {});
        assert.equal(isWorkspaceOnlyKey(['compaction', 'compactionModel']), true);
        assert.equal(isWorkspaceOnlyKey(['compaction']), false);
        assert.equal(isWorkspaceOnlyKey(['compaction', 'threshold']), false);
        assert.equal(migrateLegacyCompaction({ a: 1 }), undefined);

        fs.mkdirSync(path.dirname(files.quest), { recursive: true });
        fs.writeFileSync(files.quest, 'telegram:\n  on: true\ncompaction:\n  threshold: 5\nconfig:\n  compaction:\n    threshold: 9\n');
        const out = updateQuestFile(files.quest, (d) => ({ ...d, [QUEST_CONFIG_SECTION]: { ...(d[QUEST_CONFIG_SECTION] as object), added: true } }));
        assert.deepEqual(out, { telegram: { on: true }, config: { compaction: { threshold: 9 }, added: true } }, 'migrated before apply, config: winning');
        assert.deepEqual(parseYaml(fs.readFileSync(files.quest, 'utf8')), out);
        assert.equal(fs.existsSync(configLockPath(files.quest)), false);

        fs.writeFileSync(files.host, 'compaction:\n  keepRecent: 2\n');
        assert.equal(migrateQuestFileCompaction(files.host), true);
        assert.deepEqual(parseYaml(fs.readFileSync(files.host, 'utf8')), { config: { compaction: { keepRecent: 2 } } });
        assert.equal(migrateQuestFileCompaction(files.host), false, 'nothing left to migrate');

        fs.writeFileSync(files.host, 'config: [\n');
        assert.deepEqual(readQuestFile(files.host), { exists: true, content: {}, unreadable: true });
        assert.equal(migrateQuestFileCompaction(files.host), false);
        assert.deepEqual(readQuestFile(path.join(folder, 'config', 'none.yaml')), { exists: false, content: {} });
    });
});
