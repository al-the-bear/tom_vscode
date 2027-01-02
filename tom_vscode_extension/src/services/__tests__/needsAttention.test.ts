/**
 * The Needs-attention store (needattn1; services/needsAttention.ts, the format doc/needs_attention_store.md) and the
 * notices of its new items (services/attentionNotices.ts), on a folder of their own.
 *
 *   ATS-1 the folder is `~/.tom/attention` unless set otherwise
 *   ATS-2 posting: version, id, created, source, mode notify by default; written atomically (no temporary file left,
 *         the file is the item); the actions checked — each kind's required field, unique ids, `dismiss` reserved; a
 *         refused post writes nothing; an id taken is refused
 *   ATS-3 an item a script wrote by hand is read (unknown keys left out); a file that is no item is skipped; listed
 *         newest first; `closed: true` in `items/` counts as closed
 *   ATS-4 answering and closing: `answers/<id>.json` {id, action, at, by}; close writes `closed: true` and moves the
 *         item to `closed/`; the closed list with `includeClosed`; a closed item is not closed twice
 *   ATS-5 what is older than 30 days is deleted by the next reader (items, closed, answers, markers), the young kept
 *   ATS-6 the read marker: the items created after it are new; it never moves back
 *   ATS-7 the notice: one window claims an item (`notified/<id>`), every other is refused; the `attention` event
 *         names the item, its source, that it waits, its actions and its text
 *   ATS-8 (needattn4) the waiting items: open, `mode: wait`, not answered; the runs they make wait — only the window's
 *         quest and a run it has, with the item's title; none without a quest or run; RUNS reads the run as "waiting
 *         for user" with that title, and idle again once the item is answered or closed
 *   ATS-9 `TOM_ATTENTION_DIR`: read at activation, the posts land in the folder it names, and stay there when the
 *         variable changes afterwards; unset, `~/.tom/attention`
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    ATTENTION_MAX_AGE_DAYS, attentionAnswersDir, attentionClosedDir, attentionItemsDir, attentionRoot, claimAttentionNotice, closeAttentionItem,
    isNewAttention, listAttentionItems, markAttentionSeen, parseAttentionAction, postAttentionItem, readAttentionAnswer, readAttentionEntry,
    readAttentionSeen, setAttentionRoot, writeAttentionAnswer,
} from '../needsAttention.js';
import { attentionNotificationDraft, attentionRunWaits, noticeNewAttentionItems } from '../attentionNotices.js';
import { listWaitingAttentionItems } from '../needsAttention.js';
import { runActivity } from '../../utils/runActivity.js';
import { readAttentionFolderAtActivation, resetPomContext } from '../../utils/pomContext.js';

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'attention-store-')));
after(() => { setAttentionRoot(undefined); fs.rmSync(ROOT, { recursive: true, force: true }); });
const SOURCE = { host: 'mbp', quest: 'q1', run: 'r1', script: 'ci.sh', pid: 42 };
let n = 0;
function fresh(): string {
    const dir = path.join(ROOT, `s${++n}`);
    setAttentionRoot(dir);
    return dir;
}

describe('the Needs-attention store', () => {
    test('ATS-1: the folder', () => {
        setAttentionRoot(undefined);
        assert.equal(attentionRoot(), path.join(os.homedir(), '.tom', 'attention'));
        const dir = fresh();
        assert.equal(attentionItemsDir(), path.join(dir, 'items'));
    });

    test('ATS-2: posting', () => {
        fresh();
        const at = new Date('2026-12-15T10:00:00Z');
        const r = postAttentionItem({ title: 'Stale lock', text: 'The **flutter** lock is held.', source: SOURCE, actions: [
            { id: 'clear', label: 'Clear it', kind: 'run', command: 'rm -f lock', cwd: '/w' },
            { id: 'go', label: 'Go on', kind: 'answer' },
        ] }, at);
        assert.ok(r.ok, JSON.stringify(r));
        const item = r.ok ? r.item : undefined!;
        assert.equal(item.version, 1);
        assert.match(item.id, /^att-261215-\d{6}-[a-z0-9]{4}$/);
        assert.deepEqual([item.created, item.mode, item.source], ['2026-12-15T10:00:00.000Z', 'notify', SOURCE]);
        const files = fs.readdirSync(attentionItemsDir());
        assert.deepEqual(files, [`${item.id}.json`], 'only the item: no temporary file left');
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(attentionItemsDir(), files[0]), 'utf8')), item);
        const refused = (actions: unknown[]): string => { const x = postAttentionItem({ title: 'T', source: SOURCE, actions }); return x.ok ? '' : x.error; };
        assert.match(refused([{ id: 'a', label: 'A', kind: 'run' }]), /needs `command`/);
        assert.match(refused([{ id: 'a', label: 'A', kind: 'copy' }]), /needs `command`/);
        assert.match(refused([{ id: 'a', label: 'A', kind: 'queueTodo', todo: 'nope' }]), /<quest>\/<todo id>/);
        assert.match(refused([{ id: 'a', label: 'A', kind: 'sendPrompt' }]), /needs `prompt`/);
        assert.match(refused([{ id: 'a', label: 'A', kind: 'other' }]), /`kind` is one of/);
        assert.match(refused([{ id: 'dismiss', label: 'A', kind: 'answer' }]), /not 'dismiss'/);
        assert.match(refused([{ id: 'a', kind: 'answer' }]), /`label` is required/);
        assert.match(refused([{ id: 'a', label: 'A', kind: 'answer' }, { id: 'a', label: 'B', kind: 'answer' }]), /twice/);
        const noTitle = postAttentionItem({ title: ' ', source: SOURCE });
        assert.equal(noTitle.ok, false);
        assert.equal(fs.readdirSync(attentionItemsDir()).length, 1, 'a refused post writes nothing');
        const again = postAttentionItem({ title: 'T', source: SOURCE, id: item.id });
        assert.deepEqual(again, { ok: false, error: `there is an item ${item.id} already` });
        assert.deepEqual(parseAttentionAction({ id: 'q', label: 'Queue', kind: 'queueTodo', todo: 'q1/t1', extra: 1 }), { action: { id: 'q', label: 'Queue', kind: 'queueTodo', todo: 'q1/t1' } });
    });

    test('ATS-3: an item written by a script, the order, closed in place', () => {
        fresh();
        fs.mkdirSync(attentionItemsDir(), { recursive: true });
        const write = (id: string, extra: Record<string, unknown>): void => fs.writeFileSync(path.join(attentionItemsDir(), `${id}.json`), JSON.stringify({
            version: 1, id, created: '2026-12-15T09:00:00Z', source: { host: 'bigbeast', script: 'tom_ci' }, title: `T ${id}`, text: 'x', mode: 'wait', actions: [], future: 'ignored', ...extra,
        }));
        write('older', {});
        write('newer', { created: '2026-12-15T11:00:00Z' });
        write('done', { closed: true, created: '2026-12-15T08:00:00Z' });
        fs.writeFileSync(path.join(attentionItemsDir(), 'junk.json'), '{not json');
        fs.writeFileSync(path.join(attentionItemsDir(), 'notes.txt'), 'x');
        const open = listAttentionItems({ now: Date.parse('2026-12-15T12:00:00Z') });
        assert.deepEqual(open.map((e) => e.item.id), ['newer', 'older'], 'newest first; closed and junk left out');
        assert.equal((open[0].item as unknown as Record<string, unknown>).future, undefined);
        assert.equal(open[0].item.mode, 'wait');
        assert.ok(fs.existsSync(path.join(attentionItemsDir(), 'junk.json')), 'a file that is no item is never deleted while young');
        const all = listAttentionItems({ includeClosed: true, now: Date.parse('2026-12-15T12:00:00Z') });
        assert.deepEqual(all.map((e) => [e.item.id, e.closed]), [['newer', false], ['older', false], ['done', true]]);
    });

    test('ATS-4: answering and closing', () => {
        fresh();
        const r = postAttentionItem({ title: 'Wait', mode: 'wait', source: SOURCE, actions: [{ id: 'ok', label: 'OK', kind: 'answer' }] });
        const id = r.ok ? r.item.id : '';
        assert.equal(readAttentionAnswer(id), undefined);
        const a = writeAttentionAnswer(id, 'ok', { window: 'w1', host: 'mbp' }, new Date('2026-12-15T10:05:00Z'));
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(attentionAnswersDir(), `${id}.json`), 'utf8')), { id, action: 'ok', at: '2026-12-15T10:05:00.000Z', by: { window: 'w1', host: 'mbp' } });
        assert.deepEqual(readAttentionAnswer(id), a);
        assert.equal(readAttentionEntry(id)?.answer?.action, 'ok');
        assert.equal(closeAttentionItem(id), true);
        assert.equal(fs.existsSync(path.join(attentionItemsDir(), `${id}.json`)), false);
        const moved = JSON.parse(fs.readFileSync(path.join(attentionClosedDir(), `${id}.json`), 'utf8'));
        assert.equal(moved.closed, true);
        assert.ok(moved.updated);
        assert.equal(closeAttentionItem(id), false, 'not closed twice');
        assert.deepEqual(listAttentionItems().map((e) => e.item.id), []);
        assert.deepEqual(listAttentionItems({ includeClosed: true }).map((e) => [e.item.id, e.closed, e.answer?.action]), [[id, true, 'ok']]);
        assert.equal(readAttentionEntry(id)?.closed, true);
        assert.equal(readAttentionEntry('../x'), undefined, 'an id is a file name');
    });

    test('ATS-5: older than 30 days', () => {
        fresh();
        const now = Date.parse('2026-12-15T12:00:00Z');
        const old = new Date(now - (ATTENTION_MAX_AGE_DAYS + 1) * 86_400_000);
        const young = new Date(now - 2 * 86_400_000);
        const o = postAttentionItem({ title: 'old', source: SOURCE }, old);
        const y = postAttentionItem({ title: 'young', source: SOURCE }, young);
        const oc = postAttentionItem({ title: 'old closed', source: SOURCE }, old);
        const oid = o.ok ? o.item.id : '';
        const ocid = oc.ok ? oc.item.id : '';
        closeAttentionItem(ocid);
        writeAttentionAnswer(oid, 'x', { window: 'w', host: 'h' }, old);
        claimAttentionNotice(oid);
        fs.utimesSync(path.join(attentionRoot(), 'notified', oid), old, old);
        fs.utimesSync(path.join(attentionClosedDir(), `${ocid}.json`), old, old);
        const listed = listAttentionItems({ now, includeClosed: true });
        assert.deepEqual(listed.map((e) => e.item.title), ['young']);
        assert.equal(fs.existsSync(path.join(attentionItemsDir(), `${oid}.json`)), false);
        assert.equal(fs.existsSync(path.join(attentionAnswersDir(), `${oid}.json`)), false);
        assert.equal(fs.existsSync(path.join(attentionRoot(), 'notified', oid)), false);
        assert.ok(y.ok && fs.existsSync(path.join(attentionItemsDir(), `${y.item.id}.json`)));
    });

    test('ATS-6: the read marker', () => {
        fresh();
        assert.equal(readAttentionSeen(), undefined);
        const item = { created: '2026-12-15T10:00:00Z' } as never;
        assert.equal(isNewAttention(item), true, 'no marker: new');
        markAttentionSeen('2026-12-15T10:00:00Z');
        assert.equal(isNewAttention(item), false);
        assert.equal(isNewAttention({ created: '2026-12-15T10:00:01Z' } as never), true);
        markAttentionSeen('2026-12-14T00:00:00Z');
        assert.equal(readAttentionSeen(), '2026-12-15T10:00:00Z', 'never back');
    });

    test('ATS-7: the notice, once per item', () => {
        fresh();
        const r = postAttentionItem({ title: 'Run it', text: 'line one\n\nline two', mode: 'wait', source: SOURCE, actions: [{ id: 'c', label: 'Copy', kind: 'copy', command: 'sudo x' }] });
        const item = r.ok ? r.item : undefined!;
        const emitted: unknown[][] = [];
        assert.equal(noticeNewAttentionItems((d) => emitted.push(d)), 1, 'the first window tells it');
        assert.equal(noticeNewAttentionItems((d) => emitted.push(d)), 0, 'a second window does not');
        assert.equal(claimAttentionNotice(item.id), false);
        assert.deepEqual(attentionNotificationDraft(item), {
            type: 'attention', run: 'r1',
            user: {
                kind: 'attention-wait', key: item.id, title: 'Needs attention: Run it',
                details: ['From ci.sh, quest q1 (run r1), on mbp', 'Waits for your answer', 'Actions: Copy', 'line one', 'line two'],
            },
        });
        assert.deepEqual(emitted, [[attentionNotificationDraft(item)]]);
    });

    test('ATS-8: the waiting items and the runs they hold', () => {
        fresh();
        const post = (id: string, mode: 'wait' | 'notify', source: Record<string, unknown>): void => {
            const r = postAttentionItem({ id, title: `T ${id}`, mode, source: source as never });
            assert.ok(r.ok, JSON.stringify(r));
        };
        post('w1', 'wait', { host: 'h', quest: 'q1', run: 'r1' });
        post('w2', 'wait', { host: 'h', quest: 'q1', run: 'gone' });
        post('w3', 'wait', { host: 'h' });
        post('w4', 'wait', { host: 'h', quest: 'q2', run: 'r1' });
        post('n1', 'notify', { host: 'h', quest: 'q1', run: 'r1' });
        assert.deepEqual(listWaitingAttentionItems().map((i) => i.id).sort(), ['w1', 'w2', 'w3', 'w4'], 'mode wait only');
        const waits = (): Array<{ run: string; title: string }> => attentionRunWaits(listWaitingAttentionItems(), 'q1', ['default', 'r1']);
        assert.deepEqual(waits(), [{ run: 'r1', title: 'T w1' }], 'its quest and a run it has; none for no quest, another quest, an unknown run');
        assert.deepEqual(attentionRunWaits(listWaitingAttentionItems(), '', ['r1']), [], 'a window without a quest');
        const state = (): { state: string; detail?: string } => runActivity('r1', [], waits(), false);
        assert.deepEqual([state().state, state().detail], ['waiting for user', 'T w1']);
        writeAttentionAnswer('w1', 'x', { window: 'w', host: 'h' });
        assert.deepEqual(waits(), [], 'answered: no longer waits');
        assert.equal(state().state, 'idle');
        post('w5', 'wait', { host: 'h', quest: 'q1', run: 'r1' });
        assert.equal(state().state, 'waiting for user');
        closeAttentionItem('w5');
        assert.equal(state().state, 'idle', 'closed: no longer waits');
    });

    test('ATS-9: TOM_ATTENTION_DIR is read at activation and the posts land there', () => {
        const before = process.env.TOM_ATTENTION_DIR;
        const named = path.join(ROOT, 'from-env');
        try {
            setAttentionRoot(undefined);
            process.env.TOM_ATTENTION_DIR = named;
            assert.equal(readAttentionFolderAtActivation(), named);
            const posted = postAttentionItem({ title: 'From the environment', source: SOURCE });
            assert.ok(posted.ok, JSON.stringify(posted));
            const id = posted.ok ? posted.item.id : '';
            assert.deepEqual(fs.readdirSync(path.join(named, 'items')), [`${id}.json`], 'the post is in the folder TOM_ATTENTION_DIR names');
            process.env.TOM_ATTENTION_DIR = path.join(ROOT, 'changed-later');
            assert.equal(attentionRoot(), named, 'read at activation: a later change of the variable does not move the store');
            assert.equal(listAttentionItems().map((e) => e.item.id).join(), id);
            delete process.env.TOM_ATTENTION_DIR;
            assert.equal(readAttentionFolderAtActivation(), path.join(os.homedir(), '.tom', 'attention'), 'unset: ~/.tom/attention');
        } finally {
            if (before === undefined) { delete process.env.TOM_ATTENTION_DIR; } else { process.env.TOM_ATTENTION_DIR = before; }
            resetPomContext();
        }
    });
});
