/**
 * The notification store and its rules (collab_execution 08_cex8; utils/notificationNames.ts,
 * services/notificationStore.ts, tools/notification-tools.ts), on a sandbox file.
 *
 *   NS-1 names: letters, digits, `_`, `.`, `-`, at most 120; an empty list and other characters refused
 *   NS-2 another window: two stores on one file — a Notify in one is read by the other (the cache follows the file),
 *        a Notify that came before the Wait looked is found; the wait text counts what is there
 *   NS-3 a release's names count only for a Wait of that release (or of none); names of no release count for all
 *   NS-4 the clean-up: names of no release kept 30 days, a release's names while the release is not over;
 *        removeRelease drops one release at once; the file is rewritten only when something went
 *   NS-5 the control items: Notify and Wait for notifications validated (names, release, data only on Notify,
 *        timeoutMinutes only on Wait and > 0), their labels and queue texts
 *   NS-6 the tools: tomAi_notify writes (refusals: no store, bad names, bad release), tomAi_listNotifications reads
 *        by release and names; their timings
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { NotificationStore } from '../notificationStore';
import { GENERAL_NOTIFICATION_KEEP_DAYS, notificationNamesRefusal, pruneNotifications, waitState, type NotificationEntry } from '../../utils/notificationNames';
import { controlLabel, controlText, validateQueueControl } from '../../utils/queueControlItems';
import { listNotificationsImpl, notifyImpl } from '../../tools/notification-tools';
import { withTiming } from '../../tools/__tests__/_timing.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'notification-store-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

let seq = 0;
const fileOf = (): string => path.join(SANDBOX, `n${++seq}`, 'collab', 'notifications.jsonl');
const DAY = 24 * 60 * 60_000;

describe('the notification store', () => {
    test('NS-1: names', () => {
        assert.equal(notificationNamesRefusal(['build.done', 'phase_2-ready']), undefined);
        assert.match(String(notificationNamesRefusal([])), /non-empty list/);
        assert.match(String(notificationNamesRefusal(undefined)), /non-empty list/);
        assert.match(String(notificationNamesRefusal(['ok', 'not ok', 'x/y'])), /"not ok", "x\/y"/);
        assert.match(String(notificationNamesRefusal(['a'.repeat(121)])), /at most 120/);
    });

    test('NS-2: a Notify in another window, and one before the Wait', () => {
        const file = fileOf();
        const waiting = new NotificationStore(file);
        const other = new NotificationStore(file);
        assert.deepEqual(waitState(waiting.entries(), ['a', 'b']).text, '⏸ wait for a, b (0 of 2)');
        other.notify(['a'], 'q2/main');
        const half = waitState(waiting.entries(), ['a', 'b']);
        assert.deepEqual([half.found, half.missing, half.done, half.text], [['a'], ['b'], false, '⏸ wait for a, b (1 of 2)']);
        other.notify(['b'], 'q2/main', { data: { build: 7 } });
        assert.equal(waitState(waiting.entries(), ['a', 'b']).done, true, 'the other window\'s Notify releases it');
        // A Notify that came first: a fresh store (a Wait reached later) finds it.
        const later = new NotificationStore(file);
        assert.equal(waitState(later.entries(), ['b']).done, true);
        assert.deepEqual(later.list({ names: ['b'] }).map((e) => [e.name, e.by, e.data]), [['b', 'q2/main', { build: 7 }]]);
        // A broken line is skipped, not fatal.
        fs.appendFileSync(file, 'not json\n');
        assert.equal(new NotificationStore(file).entries().length, 2);
    });

    test('NS-3: release scope', () => {
        const entries: NotificationEntry[] = [
            { name: 'docs', at: '2026-12-01T00:00:00Z', by: 'q1/r1', release: 'tom_uam@1.2.0' },
            { name: 'general', at: '2026-12-01T00:00:00Z', by: 'q1/r1' },
        ];
        assert.equal(waitState(entries, ['docs'], 'tom_uam@1.2.0').done, true);
        assert.equal(waitState(entries, ['docs'], 'tom_uam@1.3.0').done, false, 'another release\'s name does not count');
        assert.equal(waitState(entries, ['docs']).done, true, 'a Wait of no release sees every name');
        assert.equal(waitState(entries, ['general'], 'tom_uam@1.3.0').done, true, 'a name of no release counts for every release');
    });

    test('NS-4: the 30-day clean-up and a release\'s end', () => {
        const now = new Date('2026-12-14T12:00:00Z');
        const at = (daysAgo: number): string => new Date(now.getTime() - daysAgo * DAY).toISOString();
        const entries: NotificationEntry[] = [
            { name: 'fresh', at: at(1), by: 'u' },
            { name: 'edge', at: at(GENERAL_NOTIFICATION_KEEP_DAYS), by: 'u' },
            { name: 'old', at: at(GENERAL_NOTIFICATION_KEEP_DAYS + 1), by: 'u' },
            { name: 'running', at: at(90), by: 'u', release: 'p@1.0.0' },
            { name: 'ended', at: at(0), by: 'u', release: 'p@0.9.0' },
        ];
        const over = (r: string): boolean => r === 'p@0.9.0';
        assert.deepEqual(pruneNotifications(entries, now, over).map((e) => e.name), ['fresh', 'edge', 'running']);

        const file = fileOf();
        let clock = new Date(now.getTime() - 40 * DAY);
        const store = new NotificationStore(file, () => clock);
        store.notify(['old'], 'u');
        store.notify(['running'], 'u', { release: 'p@1.0.0' });
        clock = now;
        store.notify(['fresh'], 'u');
        store.notify(['ended'], 'u', { release: 'p@0.9.0' });
        assert.equal(store.prune(() => false), 1, 'only the 40-day-old general name');
        assert.deepEqual(store.entries().map((e) => e.name), ['running', 'fresh', 'ended']);
        assert.equal(store.removeRelease('p@0.9.0'), 1);
        assert.deepEqual(store.entries().map((e) => e.name), ['running', 'fresh']);
        const kept = fs.readFileSync(file, 'utf8');
        assert.equal(store.prune(() => false), 0);
        assert.equal(fs.readFileSync(file, 'utf8'), kept, 'nothing to remove: the file stays as it was');
        assert.equal(new NotificationStore(path.join(SANDBOX, 'none.jsonl')).prune(), 0, 'no file: nothing to do');
    });

    test('NS-5: the control items', () => {
        const notify = validateQueueControl({ kind: 'notify-names', names: ['a', 'b'], release: 'tom_uam@1.2.0', data: { x: 1 } });
        assert.ok(notify.ok);
        assert.equal(controlText(notify.control), '🔔 notify a, b');
        assert.equal(controlLabel(notify.control), 'CONTROL · NOTIFY a, b');
        const wait = validateQueueControl({ kind: 'wait-notifications', names: ['a'] });
        assert.ok(wait.ok);
        assert.equal(controlText(wait.control), '⏸ wait for a (0 of 1)');
        const timed = validateQueueControl({ kind: 'wait-notifications', names: ['a', 'b'], timeoutMinutes: 5 });
        assert.ok(timed.ok);
        assert.equal(controlText(timed.control), '⏸ wait for a, b (0 of 2), at most 5 minute(s)');
        assert.equal(controlLabel(timed.control), 'CONTROL · WAIT FOR a, b (5 MIN)');
        for (const [raw, error] of [
            [{ kind: 'notify-names', names: [] }, /non-empty list/],
            [{ kind: 'wait-notifications', names: ['a b'] }, /letters, digits/],
            [{ kind: 'notify-names', names: ['a'], release: '1.2.0' }, /release/],
            [{ kind: 'wait-notifications', names: ['a'], data: 1 }, /data/],
            [{ kind: 'notify-names', names: ['a'], timeoutMinutes: 3 }, /timeoutMinutes/],
            [{ kind: 'wait-notifications', names: ['a'], timeoutMinutes: 0 }, /timeoutMinutes/],
        ] as Array<[Record<string, unknown>, RegExp]>) {
            const r = validateQueueControl(raw);
            assert.equal(r.ok, false, JSON.stringify(raw));
            assert.match(r.ok ? '' : r.error, error, JSON.stringify(raw));
        }
    });

    test('NS-6: the tools', async () => {
        const store = new NotificationStore(fileOf());
        assert.equal(JSON.parse(notifyImpl(undefined, { names: ['a'] }, 'x')).code, 'noStore');
        assert.equal(JSON.parse(notifyImpl(store, { names: ['a b'] }, 'x')).code, 'invalidNames');
        assert.equal(JSON.parse(notifyImpl(store, { names: ['a'], release: 'nope' }, 'x')).code, 'invalidRelease');
        const out = JSON.parse(await withTiming('tomAi_notify:typical', async () => notifyImpl(store, { names: ['built', 'tested'], release: 'tom_uam@1.2.0', data: { ok: true } }, 'q1/r1')));
        assert.equal(out.ok, true);
        assert.deepEqual(out.written.map((e: NotificationEntry) => [e.name, e.by, e.release, e.data]), [['built', 'q1/r1', 'tom_uam@1.2.0', { ok: true }], ['tested', 'q1/r1', 'tom_uam@1.2.0', { ok: true }]]);
        notifyImpl(store, { names: ['other'] }, 'user');
        const all = JSON.parse(await withTiming('tomAi_listNotifications:typical', async () => listNotificationsImpl(store, {})));
        assert.equal(all.count, 3);
        assert.deepEqual(JSON.parse(listNotificationsImpl(store, { release: 'tom_uam@1.2.0' })).notifications.map((e: NotificationEntry) => e.name), ['built', 'tested']);
        assert.deepEqual(JSON.parse(listNotificationsImpl(store, { names: ['other', 'tested'] })).notifications.map((e: NotificationEntry) => e.name), ['tested', 'other']);
        assert.equal(JSON.parse(listNotificationsImpl(undefined, {})).code, 'noStore');
    });
});
