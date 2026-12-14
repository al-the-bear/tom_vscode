/**
 * The format version 15 step (src/utils/queueRunsMigration.ts): each quest's queue settings keep only its own runs,
 * in a sandbox `_ai`.
 *
 *   QRMI-1 what a quest's own runs are: the standard runs, the lanes of its todos' processes (not an archived file's, not
 *        a `filed_by` run), its sessions of any host (`<session>@<run>`), its run state files (live and migrated), its
 *        queue items on this machine (not another quest's)
 *   QRMI-2 the step: the runs another quest copied into an entry leave it, the quest's own stay with their settings; the
 *        old shared `runs:` goes to the quests that use each run (a quest with an entry keeps it) and is removed; the
 *        start values stay; a dry run writes nothing; a second run changes nothing; no file, nothing
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parse, stringify } from 'yaml';

import { migrateQueueRunsByQuest, questOwnRuns } from '../queueRunsMigration.js';

const EXT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261211_queueruns-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

let n = 0;
const put = (root: string, rel: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const settingsOf = (root: string): Record<string, unknown> => parse(fs.readFileSync(path.join(root, 'queue', 'queue-settings.yaml'), 'utf8'));

/** Two quests: alpha uses `build` (a todo process), `review` (a session) and `old` (a migrated run state file); beta uses `night` (a queue item). */
function fixture(settings: Record<string, unknown>): string {
    const root = path.join(SANDBOX, `ai${++n}`);
    put(root, 'quests/alpha/todos.alpha.todo.yaml', stringify({ todos: [
        { id: 'proc1_aaaa-build', processes: [{ process: 'p', run: 'build' }] },
        { id: 'x1_aaaa-filed', filed_by: { quest: 'beta', run: 'stranger' } },
    ] }));
    put(root, 'quests/alpha/todos-archived.alpha.todo.yaml', stringify({ todos: [{ id: 'proc0_aaaa-gone', processes: [{ process: 'p', run: 'archived_lane' }] }] }));
    fs.mkdirSync(path.join(root, 'quests/alpha/history/hostb/sessions/default@review'), { recursive: true });
    put(root, 'quests/alpha/config/migrated/process-state.alpha.old.yaml', 'process: p\n');
    put(root, 'quests/beta/todos.beta.todo.yaml', 'todos: []\n');
    put(root, 'queue/m_local_beta_261211_1-x_beta.normal.entry.queue.yaml', stringify({ meta: { quest: 'beta', id: 'x' }, 'prompt-queue': [{ run: 'night' }] }));
    put(root, 'queue/m_local_alpha_261211_2-y_alpha.normal.entry.queue.yaml', stringify({ meta: { quest: 'alpha', id: 'y' }, 'prompt-queue': [{}] }));
    put(root, 'queue/queue-settings.yaml', stringify(settings));
    return root;
}

const run = (s: string): Record<string, unknown> => ({ 'auto-send-enabled': false, 'default-role': s });

describe('format version 15: each quest\'s own queue runs', () => {
    test('QRMI-1: a quest\'s own runs', () => {
        const root = fixture({});
        assert.deepEqual([...questOwnRuns(root, 'alpha')].sort(), ['build', 'default', 'old', 'planning', 'quest-keeper', 'quest-master', 'review']);
        assert.deepEqual([...questOwnRuns(root, 'beta')].sort(), ['default', 'night', 'planning', 'quest-keeper', 'quest-master']);
    });

    test('QRMI-2: the copies leave, the own runs stay, the shared list is split', () => {
        const copied = { default: run('d'), build: run('b'), review: run('r'), night: run('n'), stranger: run('s') };
        const root = fixture({
            'auto-start-enabled': true,
            runs: { night: run('shared night'), build: run('shared build'), nobody: run('x') },
            'runs-by-quest': { alpha: copied },
        });
        const changes: string[] = [];
        const ctx = { aiRoot: root, quests: ['alpha', 'beta'], change: (q: string, d: string) => changes.push(`${q}: ${d}`), problem: (q: string, d: string) => changes.push(`PROBLEM ${q}: ${d}`) };
        const before = fs.readFileSync(path.join(root, 'queue', 'queue-settings.yaml'), 'utf8');
        assert.deepEqual(migrateQueueRunsByQuest({ ...ctx, apply: false }), ['alpha', 'beta']);
        assert.equal(fs.readFileSync(path.join(root, 'queue', 'queue-settings.yaml'), 'utf8'), before, 'a dry run writes nothing');
        changes.length = 0;
        migrateQueueRunsByQuest({ ...ctx, apply: true });
        assert.deepEqual(changes, [
            'alpha: queue settings: runs of other quests removed: night, stranger',
            'beta: queue settings: its runs taken from the old shared list: night',
            '(machine): queue settings: the old shared runs list removed (night, build, nobody)',
        ]);
        const after1 = settingsOf(root);
        assert.deepEqual(after1['runs-by-quest'], {
            alpha: { default: run('d'), build: run('b'), review: run('r') },
            beta: { night: run('shared night') },
        }, 'alpha keeps its own entry; beta takes the shared night');
        assert.equal('runs' in after1, false);
        assert.equal(after1['auto-start-enabled'], true, 'the start values stay');
        changes.length = 0;
        assert.deepEqual(migrateQueueRunsByQuest({ ...ctx, apply: true }), [], 'a second run changes nothing');
        assert.deepEqual(changes, []);
        assert.deepEqual(migrateQueueRunsByQuest({ ...ctx, aiRoot: path.join(SANDBOX, 'none'), apply: true }), [], 'no file, nothing');
    });
});
