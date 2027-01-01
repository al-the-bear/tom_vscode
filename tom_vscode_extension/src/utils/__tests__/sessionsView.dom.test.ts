/**
 * The SESSIONS view (src/utils/sessionsViewRows.ts, media/sessionsView, src/handlers/sessionsView-handler.ts).
 *
 *   SV-1 the rows: `default` (the queue's) and `chat` (the panel's) first, marked, even without a file; then
 *        every session file by name; base, lifetime, profile, model, conversation, last use, dependents
 *   SV-2 the view renders each row with its description line; Reset is offered for a session file with a
 *        conversation and for `default` / `chat` (their history), Delete for a file nothing is based on (its
 *        tooltip names the dependents otherwise);
 *        a click posts the row's name
 *   SV-4 a temporary session (`tmp-<yymmdd-hhmmss>-<token>`, of an item another quest sent) is listed last and
 *        tagged temporary; a lasting session whose name merely starts with `tmp` is not
 *   SV-5 a process run's sessions (`<session>@<run>`, vscimpb44) come after the others, grouped under their run,
 *        shown by their session name with an `@<run>` tag; the row keeps the full name; a click posts it
 *   SV-6 the trail and memory setting: the row says when it is off; its toggle posts the other value with the
 *        row's name (disabled for a session without a file, which is on); the host writes it into the session
 *        file and sends the rows again
 *   SV-7 (profkind1) the profile: a pinned one only (a profile written by itself is not shown as the session's); the
 *        row names the profile its next prompt runs with and its source; the two conversation slots with their ages,
 *        ● on the live one; the pin button posts `pin` with the row's name, its icon and tooltip saying pinned or not
 *   SV-3 the host: Reset clears the id, Delete asks first and goes through deleteSession; the add command
 *        is the picker's new-session path; the folder is watched with an error listener and the store's
 *        notifications refresh the view
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { sessionRows } from '../sessionsViewRows.js';
import type { SessionRecord } from '../agentSdkSessions.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const RECORDS: SessionRecord[] = [
    { name: 'walk', mode: 'per-iteration', basedOn: 'prep', profileId: 'opus', profilePinned: true, model: 'claude-opus-5-5', updatedAt: '2026-10-26T20:00:00Z' },
    { name: 'prep', mode: 'continue', sessionId: 'S-prep', createdAt: '2026-10-26T18:00:00Z' },
    { name: 'default', mode: 'continue', sessionId: 'S-q', updatedAt: '2026-10-26T19:00:00Z' },
    { name: 'solo', mode: 'per-prompt', iteration: { key: 'k', sessionId: 'S-i' }, contributesToTrailAndMemory: false },
];

function source(...parts: string[]): string {
    return readFileSync(join(__dirname, '..', '..', '..', ...parts), 'utf-8');
}

describe('SESSIONS view', () => {
    test('SEVI-1: the rows', () => {
        const rows = sessionRows(RECORDS);
        assert.deepEqual(rows.map((r) => [r.name, r.usedBy ?? '', r.hasFile]), [
            ['default@default', 'the prompt queue (the default run\'s default session)', true], ['chat', 'the ANTHROPIC/LLM panel', false],
            ['prep', '', true], ['solo', '', true], ['walk', '', true],
        ]);
        const by = Object.fromEntries(rows.map((r) => [r.name, r]));
        assert.deepEqual(by.walk, {
            name: 'walk', hasFile: true, basedOn: 'prep', lifetime: 'per iteration', profileId: 'opus', model: 'claude-opus-5-5',
            hasConversation: false, lastUse: '2026-10-26T20:00:00Z', dependents: [], contributesToTrailAndMemory: true,
        });
        assert.deepEqual([by.solo.contributesToTrailAndMemory, by.chat.contributesToTrailAndMemory], [false, true], 'off as written; on without a file');
        assert.deepEqual([by.prep.hasConversation, by.prep.lastUse, by.prep.dependents, by.prep.lifetime], [true, '2026-10-26T18:00:00Z', ['walk'], undefined]);
        assert.deepEqual([by.solo.lifetime, by.solo.hasConversation], ['per prompt', true], 'an iteration\'s conversation counts');
        assert.deepEqual([by.chat.hasConversation, by.chat.dependents], [false, []]);
    });

    test('SEVI-4: temporary sessions', (t) => {
        const records: SessionRecord[] = [
            { name: 'tmp-261027-123456-a1b2c3d4', mode: 'continue', basedOn: 'prep' },
            { name: 'prep', mode: 'continue' },
            { name: 'tmpl', mode: 'continue' },
        ];
        const rows = sessionRows(records);
        assert.deepEqual(rows.map((r) => [r.name, !!r.temporary]), [
            ['default@default', false], ['chat', false], ['prep', false], ['tmpl', false], ['tmp-261027-123456-a1b2c3d4', true],
        ]);
        const dom = new JSDOM(source('media', 'sessionsView', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        w.acquireVsCodeApi = () => ({ postMessage: () => undefined });
        w.__INIT__ = {};
        w.eval(source('media', 'sessionsView', 'main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', quest: 'q', rows } }));
        const tags = (name: string): string[] => [...w.document.querySelectorAll(`.session[data-name="${name}"] .tag`)].map((e: Win) => e.textContent);
        assert.deepEqual(tags('tmp-261027-123456-a1b2c3d4'), ['temporary']);
        assert.deepEqual(tags('tmpl'), []);
    });

    test('SEVI-2: the view', (t) => {
        const dom = new JSDOM(source('media', 'sessionsView', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Array<Record<string, unknown>> = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(source('media', 'sessionsView', 'main.js'));
        assert.deepEqual(posted.shift(), { type: 'ready' });
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', quest: 'q', rows: sessionRows(RECORDS) } }));
        const row = (name: string): Win => w.document.querySelector(`.session[data-name="${name}"]`);
        assert.equal(row('default@default').querySelector('.tag').textContent, 'the prompt queue (the default run\'s default session)');
        assert.match(row('walk').querySelector('.meta').textContent, /^based on prep — per iteration — profile opus \(pinned in session\) · claude-opus-5-5 — no conversation yet — used /);
        const btn = (name: string, op: string): Win => row(name).querySelector(`button[data-op="${op}"]`);
        assert.equal(btn('prep', 'reset').disabled, false, 'a conversation to forget');
        assert.equal(btn('walk', 'reset').disabled, true, 'nothing to reset');
        assert.equal(btn('chat', 'reset').disabled, false, 'no file, but chat has a history of its own to reset (per-session storage)');
        assert.equal(btn('chat', 'delete').disabled, true, 'the panel\'s session is not deleted');
        assert.equal(btn('prep', 'delete').disabled, true, 'walk is based on it');
        assert.match(btn('prep', 'delete').title, /Cannot delete: walk is based on it/);
        assert.equal(btn('walk', 'delete').disabled, false);
        btn('walk', 'delete').click();
        btn('prep', 'reset').click();
        btn('prep', 'delete').click();
        assert.deepEqual(posted, [{ type: 'delete', name: 'walk' }, { type: 'reset', name: 'prep' }], 'a disabled button posts nothing');
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', quest: '', rows: [] } }));
        assert.match(w.document.getElementById('root').textContent, /No active quest/);
    });

    test('SEVI-6: the trail and memory setting', (t) => {
        const dom = new JSDOM(source('media', 'sessionsView', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Array<Record<string, unknown>> = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(source('media', 'sessionsView', 'main.js'));
        posted.length = 0;
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', quest: 'q', rows: sessionRows(RECORDS) } }));
        const row = (name: string): Win => w.document.querySelector(`.session[data-name="${name}"]`);
        const toggle = (name: string): Win => row(name).querySelector('button[data-op="trail"]');
        assert.match(row('solo').querySelector('.meta').textContent, / — no trail or memory$/);
        assert.doesNotMatch(row('prep').querySelector('.meta').textContent, /no trail or memory/);
        assert.match(toggle('solo').title, /^Trail and memory: off/);
        assert.match(toggle('prep').title, /^Trail and memory: on/);
        assert.equal(toggle('chat').disabled, true, 'no file: on, nothing to change');
        toggle('solo').click();
        toggle('prep').click();
        toggle('chat').click();
        assert.deepEqual(posted, [{ type: 'trail', name: 'solo', value: true }, { type: 'trail', name: 'prep', value: false }]);
        const handler = source('src', 'handlers', 'sessionsView-handler.ts');
        assert.match(handler, /case 'trail':[\s\S]*?setContributesToTrailAndMemory\(folder, msg\.name, msg\.value\);\s*this\.send\(\);/);
    });

    test('SEVI-3: the host', () => {
        const handler = source('src', 'handlers', 'sessionsView-handler.ts');
        // Reset clears both kinds of conversation: the SDK session and the history files, kept aside (keeperkind1).
        assert.match(handler, /case 'reset':[\s\S]*?clearSessionConversation\(folder, msg\.name\)/);
        const del = handler.slice(handler.indexOf("case 'delete':"));
        assert.ok(del.indexOf('showWarningMessage(') < del.indexOf('deleteSession(folder, msg.name)'), 'Delete asks first');
        assert.match(handler, /registerCommand\(ADD_SESSION_COMMAND,[\s\S]*?newSessionViaPicker\(quest\)/);
        assert.match(handler, /fs\.watch\(folder,[\s\S]*?watcher\.on\('error'/);
        assert.match(handler, /onSessionsChanged\(\(\) => this\.send\(\)\)/);
        const pkg = JSON.parse(source('package.json'));
        assert.deepEqual(pkg.contributes.menus['view/title'].find((m: { command: string }) => m.command === 'tomAi.sessions.add'),
            { command: 'tomAi.sessions.add', when: 'view == tomAi.sessions', group: 'navigation' });
        assert.match(source('src', 'extension.ts'), /registerSessionsView\(context\);/);
    });

    test('SEVI-5: a run\'s sessions', (t) => {
        const dom = new JSDOM(source('media', 'sessionsView', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Array<Record<string, unknown>> = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(source('media', 'sessionsView', 'main.js'));
        const records: SessionRecord[] = [
            { name: 'work@chg2', mode: 'continue' }, { name: 'work', mode: 'continue' },
            { name: 'review@chg1', mode: 'per-prompt', basedOn: 'work@chg1' }, { name: 'work@chg1', mode: 'continue' },
        ];
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', quest: 'q', rows: sessionRows(records) } }));
        const order = [...w.document.querySelectorAll('.run-group, .session')].map((e: Win) => e.classList.contains('run-group') ? `[${e.textContent.trim()}]` : e.dataset.name);
        assert.deepEqual(order, ['default@default', 'chat', 'work', '[Run chg1]', 'review@chg1', 'work@chg1', '[Run chg2]', 'work@chg2']);
        const row = w.document.querySelector('.session[data-name="work@chg1"]');
        assert.equal(row.querySelector('.name').textContent, 'work');
        assert.equal(row.querySelector('.name').title, 'work@chg1');
        assert.equal(row.querySelector('.tag.run').textContent, '@chg1');
        assert.ok(row.classList.contains('in-run'));
        assert.equal(row.querySelector('button[data-op="delete"]').disabled, true, 'review@chg1 is based on it');
        w.document.querySelector('.session[data-name="work@chg2"] button[data-op="delete"]').click();
        assert.deepEqual(posted.at(-1), { type: 'delete', name: 'work@chg2' }, 'the full name is posted');
    });
    test('SEVI-7: the pin, the slots, the profile\'s source (profkind1)', (t) => {
        const hour = 3_600_000;
        const records: SessionRecord[] = [
            { name: 'keeper', mode: 'continue', sessionId: 'S-k', conversation: 'history',
                slots: { sdk: { lastTurnAt: new Date(Date.now() - 50 * hour).toISOString(), profileId: 'opus-sdk' }, history: { lastTurnAt: new Date(Date.now() - 3 * hour).toISOString(), profileId: 'opus-direct' } } },
            { name: 'auto', mode: 'continue', profileId: 'run-default' },
        ];
        const rows = sessionRows(records);
        const by = Object.fromEntries(rows.map((r) => [r.name, r]));
        assert.equal(by.auto.profileId, undefined, 'a profile written by itself is not the session\'s');
        assert.deepEqual([by.keeper.liveSlot, Object.keys(by.keeper.slots ?? {}).sort()], ['history', ['history', 'sdk']]);
        const dom = new JSDOM(source('media', 'sessionsView', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Array<Record<string, unknown>> = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(source('media', 'sessionsView', 'main.js'));
        posted.length = 0;
        const shown = rows.map((r) => ({ ...r, effectiveProfile: r.name === 'keeper' ? { id: 'opus-direct', source: 'quest default' } : { id: 'special', source: 'pinned in session' } }));
        shown.find((r) => r.name === 'auto')!.profileId = 'special';
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', quest: 'q', rows: shown } }));
        const row = (name: string): Win => w.document.querySelector(`.session[data-name="${name}"]`);
        const meta = row('keeper').querySelector('.meta').textContent;
        assert.match(meta, /profile opus-direct \(quest default\)/);
        assert.match(meta, /SDK 2 days ago · history ● 3 hours ago/);
        const pin = (name: string): Win => row(name).querySelector('button[data-op="pin"]');
        assert.match(pin('keeper').title, /^Not pinned: the session runs with the run's and the quest's default profile/);
        assert.ok(pin('keeper').querySelector('.codicon-pin'));
        assert.match(pin('auto').title, /^Pinned: special/);
        assert.ok(pin('auto').querySelector('.codicon-pinned'));
        assert.equal(pin('chat').disabled, true, 'no file: nothing to pin into');
        pin('keeper').click();
        assert.deepEqual(posted, [{ type: 'pin', name: 'keeper' }]);
    });
});
